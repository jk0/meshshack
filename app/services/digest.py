"""A summary of the mesh over a day or a week, on screen or as a notification.

Built only from what this radio has already stored; nothing is sent over the
radio. The Statistics page shows it any time. The scheduled notification is
off by default (``app_settings.digest``) and goes to Web Push, and to the
Apprise-based integrations that have "Send monitor alerts" on.

"New" means new to this radio. "Gone quiet" is a node it used to hear often
that passed QUIET_SECONDS of silence during the period, so a mobile that only
came through once is not reported as lost.
"""

import asyncio
import logging
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from app.models import DigestSettings, MeshReport, ReportRelayChange
from app.repository import AppSettingsRepository, ReportRepository
from app.repository.messages import mention_terms_for
from app.services.repeater_health import compute_repeater_health

logger = logging.getLogger(__name__)

DAY = 86400
QUIET_SECONDS = 3 * DAY
# How well a node must have been known to be missed.
REGULAR_ADVERTS = 5
REGULAR_SPAN_SECONDS = 7 * DAY
# A route heard only once or twice is luck, not the usual route.
ROUTE_MIN_ADVERTS = 3
RELAY_MIN_MESSAGES = 50
RELAY_MIN_CHANGE = 10
MAX_LISTED = 25
MAX_CHANGES = 10

CHECK_INTERVAL_SECONDS = 30
STARTUP_DELAY_SECONDS = 60
# A digest due while RemoteTerm was down still goes out this late.
MISSED_AFTER_SECONDS = 3600


async def compute_report(days: int, now: int | None = None) -> MeshReport:
    from app.routers.messages import current_radio_name

    now = int(time.time()) if now is None else now
    start = now - days * DAY
    settings = await AppSettingsRepository.get()

    terms = mention_terms_for(current_radio_name(), settings.watch_words)
    quiet_count, quiet = await ReportRepository.get_quiet_nodes(
        start - QUIET_SECONDS,
        now - QUIET_SECONDS,
        min_adverts=REGULAR_ADVERTS,
        min_span=REGULAR_SPAN_SECONDS,
        limit=MAX_LISTED,
    )
    new_count, new_nodes = await ReportRepository.get_new_nodes(start, now, limit=MAX_LISTED)

    relays = []
    for relay in await compute_repeater_health(
        now, recent_seconds=days * DAY, baseline_seconds=days * DAY
    ):
        if min(relay.recent_total, relay.baseline_total) < RELAY_MIN_MESSAGES:
            continue
        was = round(100 * (relay.baseline_share or 0))
        share = round(100 * (relay.recent_share or 0))
        if abs(share - was) >= RELAY_MIN_CHANGE:
            relays.append(
                ReportRelayChange(
                    public_key=relay.public_key,
                    name=relay.name or f"Repeater {relay.prefix}",
                    before=was,
                    after=share,
                )
            )
    relays.sort(key=lambda r: abs(r.after - r.before), reverse=True)

    return MeshReport(
        days=days,
        start=start,
        end=now,
        channel_messages=await ReportRepository.count_channel_messages(start, now),
        channel_messages_before=await ReportRepository.count_channel_messages(
            start - days * DAY, start
        ),
        direct_messages=await ReportRepository.count_direct_messages(start, now),
        mentions=await ReportRepository.count_mentions(start, now, terms),
        top_channels=await ReportRepository.get_top_channels(start, now, limit=3),
        new_count=new_count,
        new_nodes=new_nodes,
        quiet_count=quiet_count,
        quiet_nodes=quiet,
        route_changes=await ReportRepository.get_route_changes(
            start, min_adverts=ROUTE_MIN_ADVERTS, limit=MAX_CHANGES
        ),
        relay_changes=relays[:MAX_CHANGES],
    )


def _names(names: list[str], total: int) -> str:
    shown = ", ".join(names[:3])
    more = total - min(3, len(names))
    return f"{shown} and {more} more" if more > 0 else shown


def _plural(count: int, noun: str) -> str:
    return f"{count} {noun}{'' if count == 1 else 's'}"


def report_text(report: MeshReport) -> tuple[str, str]:
    """Title and body of the notification. A week adds what changed on the mesh."""
    weekly = report.days > 1
    lines = [
        _plural(report.channel_messages, "channel message")
        + f" ({report.channel_messages_before} the {'week' if weekly else 'day'} before)"
    ]
    if report.top_channels:
        lines[0] += f", most in {report.top_channels[0].name}"
    lines.append(f"{_plural(report.direct_messages, 'DM')}, {_plural(report.mentions, 'mention')}")
    if report.new_count:
        lines.append(f"New: {_names([n.name for n in report.new_nodes], report.new_count)}")
    if weekly:
        if report.quiet_count:
            lines.append(
                f"Gone quiet: {_names([n.name for n in report.quiet_nodes], report.quiet_count)}"
            )
        if report.route_changes:
            lines.append(
                f"New route: {_names([r.name for r in report.route_changes], len(report.route_changes))}"
            )
        if report.relay_changes:
            top = report.relay_changes[0]
            lines.append(f"{top.name} carried {top.after}% of messages, was {top.before}%")
    return ("Your mesh this week" if weekly else "Your mesh today"), "\n".join(lines)


async def send_digest(days: int) -> None:
    from app.fanout.manager import fanout_manager
    from app.push.manager import push_manager

    title, body = report_text(await compute_report(days))
    await push_manager.send_notice(title, body, url_hash="#settings/statistics")
    await fanout_manager.broadcast_alert({"message": f"{title}\n{body}", "level": "info"})


def last_due(digest: DigestSettings, now: int) -> int | None:
    """When the digest was last due, at or before ``now``; None when it is off."""
    if digest.mode == "off":
        return None
    try:
        zone = ZoneInfo(digest.timezone)
    except (KeyError, ValueError, OSError):
        zone = ZoneInfo("UTC")
    local = datetime.fromtimestamp(now, zone)
    hour, minute = map(int, digest.time.split(":"))
    due = local.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if digest.mode == "weekly":
        due -= timedelta(days=(due.weekday() - digest.weekday) % 7)
    if due > local:
        due -= timedelta(days=7 if digest.mode == "weekly" else 1)
    return int(due.timestamp())


class DigestSender:
    def __init__(self) -> None:
        self._task: asyncio.Task | None = None

    async def check_once(self, now: int | None = None) -> bool:
        """Send the digest if it is due and has not gone out. True when it was sent."""
        now = int(time.time()) if now is None else now
        settings = await AppSettingsRepository.get()
        due = last_due(settings.digest, now)
        if due is None or settings.digest_last_sent >= due or now - due > MISSED_AFTER_SECONDS:
            return False
        # Recorded first: a digest that fails must not repeat every half minute.
        await AppSettingsRepository.update(digest_last_sent=now)
        await send_digest(7 if settings.digest.mode == "weekly" else 1)
        return True

    async def _loop(self) -> None:
        await asyncio.sleep(STARTUP_DELAY_SECONDS)
        while True:
            try:
                await self.check_once()
            except Exception:
                logger.exception("Digest check failed")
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


digest_sender = DigestSender()
