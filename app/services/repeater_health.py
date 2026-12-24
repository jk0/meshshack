"""Repeater relay health: notice when a repeater that usually carries traffic to
this radio stops doing so.

Uses only stored data. Each incoming channel message records the paths it
arrived by, and the last hop of a path is the repeater this radio heard it
from. For each such repeater, compare its share of recent messages (the last
few hours) with its share over the week before. A repeater that normally
carries a good share and suddenly carries almost none has probably gone deaf
or offline, which is what happened to a local repeater until its AGC reset
interval was changed: it kept transmitting its own adverts but stopped
relaying.

No radio traffic is generated.
"""

import asyncio
import json
import logging
import time
from dataclasses import dataclass
from typing import Literal

from app.models import CONTACT_TYPE_REPEATER
from app.path_utils import split_path_hex
from app.repository import (
    AppSettingsRepository,
    ContactAdvertPathRepository,
    ContactRepository,
    MessageRepository,
)
from app.services.alerts import raise_alert

logger = logging.getLogger(__name__)

RECENT_SECONDS = 6 * 3600
BASELINE_SECONDS = 7 * 86400
CHECK_INTERVAL_SECONDS = 30 * 60
STARTUP_DELAY_SECONDS = 120

# A repeater is flagged only when there is enough data to say so.
MIN_BASELINE_MESSAGES = 30
MIN_BASELINE_SHARE = 0.10
MIN_RECENT_TOTAL = 15
# Flagged when its recent share falls below this fraction of its usual share.
# Tuned on real data: a repeater going deaf dropped from about 20% to 6%, and
# another from about 88% to 33% within hours.
QUIET_RATIO = 0.5

MAX_REPEATERS = 20

RelayStatus = Literal["ok", "quiet", "not_enough_data"]


@dataclass
class RepeaterRelayHealth:
    prefix: str
    name: str | None
    public_key: str | None
    recent_count: int
    recent_total: int
    baseline_count: int
    baseline_total: int
    last_relayed_at: int | None
    status: RelayStatus

    @property
    def recent_share(self) -> float | None:
        return self.recent_count / self.recent_total if self.recent_total else None

    @property
    def baseline_share(self) -> float | None:
        return self.baseline_count / self.baseline_total if self.baseline_total else None


def _last_hops(paths_json: str | None) -> set[str]:
    if not paths_json:
        return set()
    try:
        paths = json.loads(paths_json)
    except ValueError:
        return set()
    hops: set[str] = set()
    for entry in paths if isinstance(paths, list) else []:
        path = (entry or {}).get("path") or ""
        hop_count = entry.get("path_len")
        if hop_count is None:
            hop_count = len(path) // 2
        chunks = split_path_hex(path, hop_count)
        if chunks:
            hops.add(chunks[-1].lower())
    return hops


def _classify(
    recent_count: int, recent_total: int, baseline_count: int, baseline_total: int
) -> RelayStatus:
    if baseline_count < MIN_BASELINE_MESSAGES or recent_total < MIN_RECENT_TOTAL:
        return "not_enough_data"
    baseline_share = baseline_count / baseline_total
    if baseline_share < MIN_BASELINE_SHARE:
        return "not_enough_data"
    if recent_count / recent_total < baseline_share * QUIET_RATIO:
        return "quiet"
    return "ok"


def _hop_grouper(
    repeaters: list[tuple[str, str | None]],
    heard_direct: set[str],
    resolved: dict[str, tuple[str, str | None]],
):
    """Map a last-hop hash to its group: `key:<public key>` when it resolves to
    one repeater (preferring the one heard direct), else `hop:<hash>`."""
    groups: dict[str, str] = {}  # every hop seen, so each is matched only once

    def group_of(hop: str) -> str:
        if hop not in groups:
            matches = [(key, name) for key, name in repeaters if key.startswith(hop)]
            if len(matches) > 1:
                nearby = [m for m in matches if m[0] in heard_direct]
                if len(nearby) == 1:
                    matches = nearby
            if len(matches) == 1:
                resolved[hop] = matches[0]
            groups[hop] = f"key:{resolved[hop][0]}" if hop in resolved else f"hop:{hop}"
        return groups[hop]

    return group_of


@dataclass
class RelayDay:
    """One 24-hour window, oldest first: messages via this repeater, of all relayed."""

    start: int
    count: int
    total: int


async def compute_repeater_relay_history(
    *, public_key: str | None, prefix: str, days: int, now: int | None = None
) -> list[RelayDay]:
    """Daily relay share for one repeater over the last `days` 24-hour windows.

    The repeater is named the way the health table names it: by public key when
    its hops resolve to one, else by its hop hash. Windows end at `now`.
    """
    now = int(time.time()) if now is None else now
    start = now - days * 86400
    rows = await MessageRepository.get_incoming_channel_paths(start, now)
    repeaters = [
        (key.lower(), name)
        for key, name in await ContactRepository.get_public_keys_and_names_by_type(
            CONTACT_TYPE_REPEATER
        )
    ]
    heard_direct = {
        key.lower() for key in await ContactAdvertPathRepository.get_keys_heard_direct_since(start)
    }
    group_of = _hop_grouper(repeaters, heard_direct, {})
    target = f"key:{public_key.lower()}" if public_key else f"hop:{prefix.lower()}"

    windows = [RelayDay(start=start + i * 86400, count=0, total=0) for i in range(days)]
    for received_at, paths_json in rows:
        hops = _last_hops(paths_json)
        if not hops:
            continue
        index = min((received_at - start) // 86400, days - 1)
        if index < 0:
            continue
        window = windows[index]
        window.total += 1
        if any(group_of(hop) == target for hop in hops):
            window.count += 1
    return windows


async def compute_repeater_health(
    now: int | None = None,
    *,
    recent_seconds: int = RECENT_SECONDS,
    baseline_seconds: int = BASELINE_SECONDS,
) -> list[RepeaterRelayHealth]:
    """Per-repeater relay share, most-used repeaters first."""
    now = int(time.time()) if now is None else now
    recent_start = now - recent_seconds
    baseline_start = recent_start - baseline_seconds

    rows = await MessageRepository.get_incoming_channel_paths(baseline_start, now)
    repeaters = [
        (key.lower(), name)
        for key, name in await ContactRepository.get_public_keys_and_names_by_type(
            CONTACT_TYPE_REPEATER
        )
    ]

    # One repeater shows up under 1-, 2- and 3-byte hashes depending on the
    # sender's path hash mode. Group hops by the repeater they resolve to, and
    # keep a hop that matches several repeaters (or none) on its own.
    resolved: dict[str, tuple[str, str | None]] = {}  # hop -> (public_key, name)

    # The last hop handed the message straight to this radio, so it must be a
    # repeater heard direct. That settles most short (1-byte) hashes that
    # several known repeaters share.
    heard_direct = {
        key.lower()
        for key in await ContactAdvertPathRepository.get_keys_heard_direct_since(baseline_start)
    }

    group_of = _hop_grouper(repeaters, heard_direct, resolved)

    counts: dict[str, list[int]] = {}  # group -> [recent, baseline]
    longest_hop: dict[str, str] = {}
    identity: dict[str, tuple[str | None, str | None]] = {}
    last_relayed: dict[str, int] = {}
    recent_total = 0
    baseline_total = 0

    for received_at, paths_json in rows:
        hops = _last_hops(paths_json)
        if not hops:
            continue  # heard direct, no repeater involved
        recent = received_at >= recent_start
        if recent:
            recent_total += 1
        else:
            baseline_total += 1
        groups: dict[str, str] = {}
        for hop in hops:
            groups.setdefault(group_of(hop), hop)
        for group, hop in groups.items():
            bucket = counts.setdefault(group, [0, 0])
            bucket[0 if recent else 1] += 1
            if len(hop) > len(longest_hop.get(group, "")):
                longest_hop[group] = hop
            identity[group] = resolved.get(hop, (None, None))
            if received_at > last_relayed.get(group, 0):
                last_relayed[group] = received_at

    results: list[RepeaterRelayHealth] = []
    for group, (recent_count, baseline_count) in counts.items():
        public_key, name = identity[group]
        results.append(
            RepeaterRelayHealth(
                prefix=longest_hop[group],
                name=name,
                public_key=public_key,
                recent_count=recent_count,
                recent_total=recent_total,
                baseline_count=baseline_count,
                baseline_total=baseline_total,
                last_relayed_at=last_relayed.get(group),
                status=_classify(recent_count, recent_total, baseline_count, baseline_total),
            )
        )
    results.sort(key=lambda r: r.baseline_count + r.recent_count, reverse=True)
    return results[:MAX_REPEATERS]


def _label(health: RepeaterRelayHealth) -> str:
    return health.name or f"repeater {health.prefix}"


class RepeaterHealthMonitor:
    """Checks periodically and raises one alert per repeater per quiet spell."""

    def __init__(self) -> None:
        self._alerted: set[str] = set()
        self._task: asyncio.Task | None = None

    async def check_once(self, now: int | None = None) -> None:
        if not (await AppSettingsRepository.get()).alert_kinds.relaying:
            self._alerted.clear()
            return
        for health in await compute_repeater_health(now):
            # The prefix grows when a longer hash of the same repeater is heard.
            alert_key = health.public_key or health.prefix
            if health.status == "quiet" and alert_key not in self._alerted:
                self._alerted.add(alert_key)
                usual = round(100 * (health.baseline_share or 0))
                recent = round(100 * (health.recent_share or 0))
                logger.warning(
                    "%s relayed %d%% of recent channel traffic (usually %d%%)",
                    _label(health),
                    recent,
                    usual,
                )
                raise_alert(
                    f"{_label(health)} is relaying much less than usual",
                    level="warning",
                    details=f"It carried {recent}% of channel messages heard in the last "
                    f"{RECENT_SECONDS // 3600} hours, against {usual}% over the week before.",
                )
            elif health.status == "ok" and alert_key in self._alerted:
                self._alerted.discard(alert_key)
                raise_alert(f"{_label(health)} is relaying again", level="ok")

    async def _loop(self) -> None:
        # Let startup settle (radio connect, sync) before the first check.
        await asyncio.sleep(STARTUP_DELAY_SECONDS)
        while True:
            try:
                await self.check_once()
            except Exception:
                logger.exception("Repeater health check failed")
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


repeater_health_monitor = RepeaterHealthMonitor()
