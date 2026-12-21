"""Quiet hours: hold notifications overnight, apart from the ones let through.

Off by default. While on, Web Push and the Apprise-based integrations ask
``holds_message`` before notifying, and hand what was held to a
``QuietDigest``, which sends one summary when quiet hours end. Open tabs apply
the same rule to desktop notifications (``frontend/src/utils/quietHours.ts``).

What was held is stored, one row per notifier, so a restart during quiet
hours still sends the summary. The messages themselves are in the app either way.
"""

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from app.models import CONTACT_TYPE_REPEATER, CONTACT_TYPE_ROOM, AppSettings, QuietHours

logger = logging.getLogger(__name__)

# How often a waiting digest looks again, so a changed or switched-off
# schedule takes effect without waiting for the old end time.
CHECK_SECONDS = 60
# A stored summary older than this is dropped instead of sent.
STALE_SECONDS = 86400
MAX_NAMED_CONVERSATIONS = 3


def _minutes(clock: str) -> int:
    hours, minutes = clock.split(":")
    return int(hours) * 60 + int(minutes)


def is_quiet(quiet: QuietHours, now: datetime | None = None) -> bool:
    """Whether ``now`` (an aware datetime) falls in the quiet window."""
    if not quiet.enabled:
        return False
    try:
        zone = ZoneInfo(quiet.timezone)
    except (ZoneInfoNotFoundError, ValueError, OSError):
        logger.warning("Quiet hours: unknown time zone %r, using UTC", quiet.timezone)
        zone = ZoneInfo("UTC")
    local = now.astimezone(zone) if now else datetime.now(zone)
    minute = local.hour * 60 + local.minute
    start, end = _minutes(quiet.start), _minutes(quiet.end)
    if start < end:
        return start <= minute < end
    return minute >= start or minute < end  # past midnight


async def message_kind(data: dict, settings: AppSettings) -> Literal["dm", "mention"] | None:
    """A direct message from a person (not a repeater or room), or a message in
    a channel or room that mentions this radio or has a watch word."""
    msg_type = data.get("type")
    if msg_type not in ("CHAN", "PRIV") or data.get("outgoing"):
        return None
    from app.repository import ContactRepository
    from app.repository.messages import mention_terms_for, message_body
    from app.routers.messages import current_radio_name

    if msg_type == "PRIV":
        try:
            contact = await ContactRepository.get_by_key(data.get("conversation_key") or "")
        except Exception:
            contact = None
        if contact is not None and contact.type == CONTACT_TYPE_REPEATER:
            return None
        if contact is None or contact.type != CONTACT_TYPE_ROOM:
            return "dm"

    text = message_body(data.get("text"), data.get("sender_name")).lower()
    terms = mention_terms_for(current_radio_name(), settings.watch_words)
    return "mention" if any(term.lower() in text for term in terms) else None


async def _from_favorite(data: dict) -> bool:
    """Sent by a favorite contact, in a DM, room or channel."""
    from app.repository import ContactRepository

    sender_key = (data.get("sender_key") or "").lower()
    if not sender_key and data.get("type") == "PRIV":
        sender_key = (data.get("conversation_key") or "").lower()
    sender_name = data.get("sender_name")
    for favorite in await ContactRepository.get_favorites():
        if sender_key:
            if favorite.public_key.lower().startswith(sender_key):
                return True
        elif sender_name and favorite.name == sender_name:
            return True
    return False


async def quiet_now() -> bool:
    """Whether quiet hours are on now. No when that cannot be read: better to
    notify than to lose an alert."""
    from app.repository import AppSettingsRepository

    try:
        return is_quiet((await AppSettingsRepository.get()).quiet_hours)
    except Exception:
        logger.debug("Quiet hours: could not read settings", exc_info=True)
        return False


async def holds_message(data: dict) -> bool:
    """True when quiet hours are on now and nothing lets this message through."""
    try:
        return await _holds_message(data)
    except Exception:
        logger.debug("Quiet hours: check failed, notifying", exc_info=True)
        return False


async def _holds_message(data: dict) -> bool:
    from app.repository import AppSettingsRepository

    settings = await AppSettingsRepository.get()
    quiet = settings.quiet_hours
    if not is_quiet(quiet):
        return False
    if quiet.allow_dms or quiet.allow_mentions:
        kind = await message_kind(data, settings)
        if (kind == "dm" and quiet.allow_dms) or (kind == "mention" and quiet.allow_mentions):
            return False
    return not (quiet.allow_favorites and await _from_favorite(data))


class QuietDigest:
    """Counts what was held and sends one summary when quiet hours end.

    ``bucket`` names the stored row (Web Push, or one Apprise-family config).
    Without one, the count stays in memory, which is what the tests use.
    """

    def __init__(
        self, deliver: Callable[[str], Awaitable[None]], *, bucket: str | None = None
    ) -> None:
        self._deliver = deliver
        self._bucket = bucket
        self._counts: dict[str, int] = {}
        self._names: dict[str, str] = {}
        self._alerts: list[str] = []
        self._task: asyncio.Task | None = None
        self._loaded = bucket is None
        self._lock = asyncio.Lock()

    async def add_message(self, data: dict) -> None:
        key = f"{data.get('type')}-{data.get('conversation_key')}"
        name = data.get("channel_name") if data.get("type") == "CHAN" else data.get("sender_name")
        async with self._lock:
            await self._load()
            self._counts[key] = self._counts.get(key, 0) + 1
            self._names[key] = name or "a conversation"
            await self._save()
            self._arm()

    async def add_alert(self, message: str) -> None:
        async with self._lock:
            await self._load()
            self._alerts.append(message)
            await self._save()
            self._arm()

    async def restore(self) -> None:
        """Load what was held before a restart. It is sent once quiet hours have ended.

        Sending happens in the background, so a slow service does not hold up the start.
        """
        async with self._lock:
            await self._load()
            if self._counts or self._alerts:
                self._arm()

    def _arm(self) -> None:
        """Start the wait. Call while holding ``_lock``; the wait itself does not."""
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._wait_and_send())

    def summary(self) -> str:
        lines = []
        total = sum(self._counts.values())
        if total:
            busiest = sorted(self._counts, key=lambda k: self._counts[k], reverse=True)
            names = [self._names[key] for key in busiest[:MAX_NAMED_CONVERSATIONS]]
            more = len(busiest) - len(names)
            if more:
                names.append(f"{more} more")
            where = names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"
            noun = "message" if total == 1 else "messages"
            lines.append(f"{total} {noun} during quiet hours, in {where}")
        lines.extend(self._alerts)
        return "\n".join(lines)

    async def _load(self) -> None:
        if self._loaded or not self._bucket:
            return
        try:
            from app.repository.quiet_digest import QuietDigestRepository

            payload = await QuietDigestRepository.load(self._bucket)
        except Exception:
            logger.warning("Quiet hours: could not load the stored summary", exc_info=True)
            return
        # After days off, or a notifier switched back on, it is no longer news.
        if not payload or time.time() - payload.get("at", 0) > STALE_SECONDS:
            self._loaded = True
            return
        try:
            counts = payload.get("counts")
            names = payload.get("names")
            alerts = payload.get("alerts")
            if isinstance(counts, dict):
                self._counts = {str(key): int(value) for key, value in counts.items()}
            if isinstance(names, dict):
                self._names = {str(key): str(value) for key, value in names.items()}
            if isinstance(alerts, list):
                self._alerts = [str(item) for item in alerts]
        except (TypeError, ValueError):
            logger.warning("Quiet hours: stored summary could not be read", exc_info=True)
            return
        self._loaded = True

    async def _save(self) -> None:
        if not self._bucket or not self._loaded:
            return
        try:
            from app.repository.quiet_digest import QuietDigestRepository

            if self._counts or self._alerts:
                await QuietDigestRepository.save(
                    self._bucket,
                    {
                        "at": time.time(),
                        "counts": self._counts,
                        "names": self._names,
                        "alerts": self._alerts,
                    },
                )
            else:
                await QuietDigestRepository.delete(self._bucket)
        except Exception:
            logger.warning("Quiet hours: could not store the summary", exc_info=True)

    async def _finish(self) -> None:
        """Send what was held, then forget it. A message held during the send starts another."""
        async with self._lock:
            text = self.summary()
            self._counts, self._names, self._alerts = {}, {}, []
        try:
            if text:
                await self._deliver(text)
        except Exception:
            logger.warning("Quiet hours: could not send the summary", exc_info=True)
        async with self._lock:
            # Only now, so that stopping during the send does not lose it.
            await self._save()
            if self._task is asyncio.current_task():
                self._task = None
            if self._counts or self._alerts:
                self._arm()

    async def _wait_and_send(self) -> None:
        while await quiet_now():
            await asyncio.sleep(CHECK_SECONDS)
        await self._finish()

    async def stop(self) -> None:
        """Cancel the wait. The stored summary stays, and is read again at the next start."""
        self._loaded = self._bucket is None
        task, self._task = self._task, None
        if task is None:
            return
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
