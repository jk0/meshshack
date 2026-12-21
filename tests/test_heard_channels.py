"""Open and hashtag channels heard: named by trying names, never by chance."""

import hmac
import random
from hashlib import sha256
from unittest.mock import patch

import pytest
from Crypto.Cipher import AES

from app.channel_constants import PUBLIC_CHANNEL_KEY, PUBLIC_CHANNEL_NAME
from app.repository import (
    ChannelRepository,
    HeardChannelRepository,
    MessageRepository,
    RawPacketRepository,
)
from app.services import heard_channels
from app.services.heard_channels import HeardChannelFinder, _Packet, hashtag_key, match_names

NOW = 1_800_000_000
SECRET = bytes(range(16))


def _payload(key: bytes, text: str, at: int = NOW) -> bytes:
    plain = at.to_bytes(4, "little") + b"\x00" + text.encode() + b"\x00"
    cipher = AES.new(key, AES.MODE_ECB).encrypt(plain.ljust(-(-len(plain) // 16) * 16, b"\x00"))
    mac = hmac.new(key + bytes(16), cipher, sha256).digest()[:2]
    return sha256(key).digest()[:1] + mac + cipher


async def _hear(key: bytes, text: str, at: int = NOW - 60) -> int:
    # Flood route, group text, no path.
    packet_id, _ = await RawPacketRepository.create(b"\x15\x00" + _payload(key, text, at), at)
    return packet_id


async def _hashtag(name: str) -> str:
    key = hashtag_key(name).hex().upper()
    await ChannelRepository.upsert(key=key, name=name, is_hashtag=True)
    return key


async def _message(key: str, text: str, at: int = NOW - 60):
    await MessageRepository.create(
        msg_type="CHAN", text=text, conversation_key=key, sender_timestamp=at, received_at=at
    )


@pytest.fixture(autouse=True)
def words():
    with patch.object(
        heard_channels, "_word_names", side_effect=lambda: iter(["#weather", "#traffic", "#zoo"])
    ) as names:
        yield names


async def test_lists_added_and_found_channels_busiest_first(test_db, words):
    madison = await _hashtag("#madison")
    for i in range(3):
        await _message(madison, f"Al: {i}", NOW - 100 - i)
    await _hear(hashtag_key("#madison"), "Al: from before it was added")
    await _hear(hashtag_key("#weather"), "Bo: rain", NOW - 90)
    await _hear(hashtag_key("#weather"), "Bo: snow", NOW - 80)
    await _hear(hashtag_key("#weather"), "Bo: long ago", NOW - 8 * 86400)
    await _hear(SECRET, "Cy: private")
    # Private channels stay out, also when added here.
    await ChannelRepository.upsert(key=SECRET.hex().upper(), name="family")
    await _message(SECRET.hex().upper(), "Cy: hi")

    finder = HeardChannelFinder()
    before = await finder.get(NOW)
    assert (before.checked_at, [c.name for c in before.channels]) == (None, ["#madison"])

    await finder.scan(NOW)
    heard = await finder.get(NOW)
    assert [(c.name, c.added, c.messages, c.last_heard) for c in heard.channels] == [
        ("#madison", True, 3, NOW - 100),
        ("#weather", False, 2, NOW - 80),
    ]
    assert heard.unnamed_packets == 1

    # Nothing new: the word list is not gone through again.
    words.reset_mock()
    await finder.scan(NOW + 60)
    words.assert_not_called()
    assert (await finder.get(NOW + 60)).channels == heard.channels
    # A week later they are gone.
    assert (await finder.get(NOW + 8 * 86400)).channels == []


async def test_public_and_a_removed_channel_are_named(test_db):
    await _hear(bytes.fromhex(PUBLIC_CHANNEL_KEY), "Al: hello all")
    await _message(hashtag_key("#traffic").hex().upper(), "Al: jam")
    await _hear(hashtag_key("#traffic"), "Al: clear")
    finder = HeardChannelFinder()
    await finder.scan(NOW)
    found = {c.name: (c.added, c.messages) for c in (await finder.get(NOW)).channels}
    assert found == {"#traffic": (False, 2), PUBLIC_CHANNEL_NAME: (False, 1)}


async def test_names_from_messages_and_from_the_user(test_db):
    await _hear(hashtag_key("#mke-hikers"), "Al: hi")
    await _hear(hashtag_key("#Odd-One_2"), "Al: hi")
    await _message("AB" * 16, "Bo: join #MKE-hikers, see https://a.example/#frag")
    finder = HeardChannelFinder()
    await finder.scan(NOW)
    assert [c.name for c in (await finder.get(NOW)).channels] == ["#mke-hikers"]

    assert await finder.try_name("#nothing") == 0
    assert await finder.try_name("#Odd-One_2") == 1
    assert {c.name for c in (await finder.get(NOW)).channels} == {"#mke-hikers", "#Odd-One_2"}
    # Remembered over a restart.
    again = HeardChannelFinder()
    await again.scan(NOW)
    assert len((await again.get(NOW)).channels) == 2


async def test_adding_with_older_messages_does_not_count_twice(test_db):
    packet = await _hear(hashtag_key("#weather"), "Bo: rain")
    finder = HeardChannelFinder()
    await finder.scan(NOW)
    key = await _hashtag("#weather")
    await _message(key, "Bo: rain")
    [message] = await MessageRepository.get_all(conversation_key=key)
    await RawPacketRepository.mark_decrypted(packet, message.id)
    await finder.scan(NOW)
    [channel] = (await finder.get(NOW)).channels
    assert (channel.added, channel.messages) == (True, 1)
    assert await HeardChannelRepository.get_unread_packet_ids(0) == set()


def test_chance_matches_are_refused():
    """Packets of random bytes, each with the right hash and check for a wrong key."""
    rng = random.Random(1)
    key = hashtag_key("#zoo")
    packets = []
    for i in range(3000):
        cipher = rng.randbytes(32)
        mac = hmac.new(key + bytes(16), cipher, sha256).digest()[:2]
        packets.append(_Packet(i, NOW, sha256(key).digest()[:1] + mac + cipher))
    assert match_names(["#zoo"], packets, check_time=True) == {}


async def test_endpoints(test_db, client):
    with patch("app.routers.statistics.heard_channel_finder", HeardChannelFinder()) as finder:
        await finder.scan(NOW)
        body = (await client.get("/api/statistics/channels-heard")).json()
        assert body["channels"] == [] and body["checked_at"] == NOW
        tried = await client.post("/api/statistics/channels-heard/try", params={"name": " mke "})
        assert tried.json() == {"name": "#mke", "packets": 0}
        bad = await client.post("/api/statistics/channels-heard/try", params={"name": "#"})
        assert bad.status_code == 422


def test_the_word_list_ships_with_the_app(words):
    import gzip

    with gzip.open(heard_channels.WORDS_FILE, "rt", encoding="utf-8") as lines:
        listed = {line.strip() for line in lines}
    assert {"weather", "wordle", "madison"} <= listed
