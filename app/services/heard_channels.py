"""Which open and hashtag channels are in the air, added here or not.

A channel packet carries one byte of its key's hash and encrypted text, never a
name. But a hashtag channel's key is made from its name, so trying names finds
it: a word whose key opens a packet is that channel. Tried are a list of
common words, names written as #name in messages, and names the user enters.
Channels with a secret key are never opened; their packets are only counted.

Works on packets already stored, and sends nothing over the radio. Results are
kept in memory and worked out again after a restart.

``app/channel_words.txt.gz`` is the English word list of the MIT-licensed
npm package meshcore-hashtag-cracker (see ``app/channel_words.LICENSE``).
"""

import asyncio
import gzip
import logging
import time
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path

from app.channel_constants import PUBLIC_CHANNEL_KEY, PUBLIC_CHANNEL_NAME
from app.decoder import PayloadType, decrypt_group_text, parse_packet
from app.models import HeardChannel, HeardChannels
from app.repository import ChannelRepository, HeardChannelRepository

logger = logging.getLogger(__name__)

WORDS_FILE = Path(__file__).resolve().parent.parent / "channel_words.txt.gz"
DAY = 86400
WINDOW_DAYS = 7
MENTIONED_DAYS = 30
STARTUP_DELAY_SECONDS = 90
CHECK_INTERVAL_SECONDS = 3600
BATCH = 5000
# The newest unnamed packets kept in memory; far more than a week of a busy mesh.
MAX_UNNAMED = 50_000
# With half a million words, chance alone would "open" a packet now and then. A
# wrong key also gives a random time, so the time inside has to make sense.
MAX_CLOCK_ERROR_SECONDS = 30 * DAY


@dataclass(frozen=True)
class _Packet:
    id: int
    at: int
    payload: bytes


def hashtag_key(name: str) -> bytes:
    return sha256(name.encode()).digest()[:16]


def _opens(packet: _Packet, key: bytes, *, check_time: bool) -> bool:
    opened = decrypt_group_text(packet.payload, key)
    if opened is None:
        return False
    if check_time and abs(opened.timestamp - packet.at) > MAX_CLOCK_ERROR_SECONDS:
        return False
    return bool(opened.message) and all(c.isprintable() or c in "\n\r\t" for c in opened.message)


def match_names(
    names: Iterable[str], packets: Iterable[_Packet], *, check_time: bool
) -> dict[str, list[_Packet]]:
    """The packets each name opens; names without one are left out."""
    by_hash: dict[int, list[_Packet]] = {}
    for packet in packets:
        by_hash.setdefault(packet.payload[0], []).append(packet)
    found: dict[str, list[_Packet]] = {}
    for count, name in enumerate(names):
        if count % 5000 == 4999:
            time.sleep(0.002)  # let the radio have a turn
        key = _key_of(name)
        candidates = by_hash.get(sha256(key).digest()[0])
        if candidates:
            opened = [p for p in candidates if _opens(p, key, check_time=check_time)]
            if opened:
                found[name] = opened
    return found


def _key_of(name: str) -> bytes:
    return bytes.fromhex(PUBLIC_CHANNEL_KEY) if name == PUBLIC_CHANNEL_NAME else hashtag_key(name)


def _word_names() -> Iterator[str]:
    with gzip.open(WORDS_FILE, "rt", encoding="utf-8") as words:
        for word in words:
            if word := word.strip():
                yield f"#{word}"


def _name_keys(keys: set[str]) -> dict[str, str]:
    """Names from the word list for channel keys, for removed channels with messages."""
    found = {}
    for count, name in enumerate(_word_names()):
        if count % 5000 == 4999:
            time.sleep(0.002)
        key = hashtag_key(name).hex().upper()
        if key in keys:
            found[key] = name
    return found


def _read_group_packets(rows: list[tuple[int, int, bytes]]) -> list[_Packet]:
    packets = []
    for packet_id, at, data in rows:
        info = parse_packet(data)
        if info and info.payload_type == PayloadType.GROUP_TEXT and len(info.payload) > 3:
            packets.append(_Packet(packet_id, at, info.payload))
    return packets


class HeardChannelFinder:
    def __init__(self) -> None:
        self._task: asyncio.Task | None = None
        self._lock = asyncio.Lock()
        self._last_id = 0
        self._unnamed: dict[int, _Packet] = {}
        self._named: dict[str, dict[int, _Packet]] = {}
        # Names of keys with stored messages; None: looked for and not found.
        self._key_names: dict[str, str | None] = {}
        self.checked_at: int | None = None

    def _take(self, found: dict[str, list[_Packet]]) -> None:
        for name, packets in found.items():
            for packet in packets:
                if self._unnamed.pop(packet.id, None):
                    self._named.setdefault(name, {})[packet.id] = packet

    async def scan(self, now: int | None = None) -> None:
        """Look through what was heard since the last scan."""
        now = int(time.time()) if now is None else now
        since = now - WINDOW_DAYS * DAY
        async with self._lock:
            fresh: list[_Packet] = []
            while True:
                rows = await HeardChannelRepository.get_unread_packets(since, self._last_id, BATCH)
                if not rows:
                    break
                fresh += await asyncio.to_thread(_read_group_packets, rows)
                self._last_id = rows[-1][0]
            self._unnamed.update((packet.id, packet) for packet in fresh)

            # Forget what is too old, or was opened since by a channel added here.
            unread = await HeardChannelRepository.get_unread_packet_ids(since)
            self._unnamed = {i: p for i, p in self._unnamed.items() if i in unread}
            for old in sorted(self._unnamed)[: max(0, len(self._unnamed) - MAX_UNNAMED)]:
                del self._unnamed[old]
            named = {
                name: {i: p for i, p in packets.items() if i in unread}
                for name, packets in self._named.items()
            }
            self._named = {name: packets for name, packets in named.items() if packets}

            # A few likely names against everything, then the word list against what is new.
            likely = {PUBLIC_CHANNEL_NAME, *named, *(c.name for c in await self._open_channels())}
            likely |= {f"#{name}" for name in await HeardChannelRepository.get_tried_names()}
            mentioned = await HeardChannelRepository.get_mentioned_names(now - MENTIONED_DAYS * DAY)
            likely |= {f"#{name}" for name in mentioned}
            unnamed = list(self._unnamed.values())
            self._take(await asyncio.to_thread(match_names, likely, unnamed, check_time=False))
            fresh = [packet for packet in fresh if packet.id in self._unnamed]
            if fresh:
                self._take(
                    await asyncio.to_thread(match_names, _word_names(), fresh, check_time=True)
                )

            stored = await HeardChannelRepository.count_messages(since)
            self._key_names |= {
                _key_of(name).hex().upper(): name for name in likely | {*self._named}
            }
            added = {channel.key.upper() for channel in await ChannelRepository.get_all()}
            nameless = set(stored) - added - set(self._key_names)
            if nameless:
                self._key_names |= dict.fromkeys(nameless)
                self._key_names |= await asyncio.to_thread(_name_keys, nameless)
            self.checked_at = now

    @staticmethod
    async def _open_channels() -> list:
        """Channels added here whose key is no secret."""
        return [
            channel
            for channel in await ChannelRepository.get_all()
            if channel.key.upper() == PUBLIC_CHANNEL_KEY
            or (
                channel.name.startswith("#")
                and channel.key.upper() == hashtag_key(channel.name).hex().upper()
            )
        ]

    async def try_name(self, name: str) -> int:
        """Try a hashtag name (with its #) now and from now on. How many packets it opens."""
        await HeardChannelRepository.add_tried_name(name[1:], int(time.time()))
        async with self._lock:
            unnamed = list(self._unnamed.values())
            self._take(await asyncio.to_thread(match_names, [name], unnamed, check_time=False))
            self._key_names[_key_of(name).hex().upper()] = name
            return len(self._named.get(name, {}))

    async def get(self, now: int | None = None) -> HeardChannels:
        now = int(time.time()) if now is None else now
        since = now - WINDOW_DAYS * DAY
        stored = await HeardChannelRepository.count_messages(since)
        added = {channel.key.upper(): channel for channel in await ChannelRepository.get_all()}
        channels: dict[str, HeardChannel] = {}
        for channel in await self._open_channels():
            key = channel.key.upper()
            if key in stored:
                count, last = stored[key]
                channels[key] = HeardChannel(
                    key=key, name=channel.name, added=True, messages=count, last_heard=last
                )
        for key, (count, last) in stored.items():
            name = self._key_names.get(key)
            if key not in added and name:
                channels[key] = HeardChannel(
                    key=key, name=name, added=False, messages=count, last_heard=last
                )
        for name, packets in self._named.items():
            key = _key_of(name).hex().upper()
            times = [packet.at for packet in packets.values() if packet.at > since]
            if key in added or not times:
                continue
            heard = channels.setdefault(
                key, HeardChannel(key=key, name=name, added=False, messages=0, last_heard=0)
            )
            heard.messages += len(times)
            heard.last_heard = max(heard.last_heard, *times)
        return HeardChannels(
            days=WINDOW_DAYS,
            checked_at=self.checked_at,
            channels=sorted(channels.values(), key=lambda c: (-c.messages, c.name)),
            unnamed_packets=sum(packet.at > since for packet in self._unnamed.values()),
        )

    async def _loop(self) -> None:
        await asyncio.sleep(STARTUP_DELAY_SECONDS)
        while True:
            try:
                await self.scan()
            except Exception:
                logger.exception("Looking for channels heard failed")
            await asyncio.sleep(CHECK_INTERVAL_SECONDS)

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self._task is None:
            return
        self._task.cancel()
        try:
            await self._task
        except asyncio.CancelledError:
            pass
        self._task = None


heard_channel_finder = HeardChannelFinder()
