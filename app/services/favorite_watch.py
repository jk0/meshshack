"""Alerts for favorite contacts: gone quiet, or reached over a new route.

Checks favorites every few minutes against what this radio has heard:

- Quiet: not heard for `favorite_quiet_hours` (a setting; 0 turns it off).
  One alert per quiet spell, and a note when the favorite is heard again.
  Companions and repeaters can be turned off apart (`alert_kinds`).
- New route: its learned direct route changed from one known route to
  another. Losing a route (back to flood) is not reported: DM retries reset
  routes on purpose.

Alert state lives in memory, so a restart may repeat a current alert once.
"""

import asyncio
import logging
import time

from app.models import CONTACT_TYPE_REPEATER, CONTACT_TYPE_ROOM, CONTACT_TYPE_SENSOR, Contact
from app.repository import AppSettingsRepository, ContactRepository
from app.services.alerts import raise_alert

logger = logging.getLogger(__name__)

CHECK_INTERVAL_SECONDS = 10 * 60
STARTUP_DELAY_SECONDS = 180
DEFAULT_QUIET_HOURS = 24
_INFRASTRUCTURE = (CONTACT_TYPE_REPEATER, CONTACT_TYPE_ROOM, CONTACT_TYPE_SENSOR)


def _name(contact: Contact) -> str:
    return contact.name or contact.public_key[:12]


def _route(contact: Contact) -> str | None:
    """The learned direct route, or None when it has none (flood)."""
    if contact.direct_path_len is None or contact.direct_path_len < 0:
        return None
    return (contact.direct_path or "").lower()


def _describe_hours(seconds: int) -> str:
    hours = seconds // 3600
    if hours < 48:
        return f"{hours} hour{'s' if hours != 1 else ''}"
    return f"{hours // 24} days"


class FavoriteWatchMonitor:
    def __init__(self) -> None:
        # Favorites alerted about, with the time each was last heard then.
        self._quiet: dict[str, int | None] = {}
        self._routes: dict[str, str | None] = {}
        self._task: asyncio.Task | None = None

    async def check_once(self, now: int | None = None) -> None:
        now = int(time.time()) if now is None else now
        settings = await AppSettingsRepository.get()
        quiet_after = max(0, settings.favorite_quiet_hours) * 3600
        kinds = settings.alert_kinds
        favorites = await ContactRepository.get_favorites()
        current = {c.public_key for c in favorites}
        # Unfavorited contacts drop out of the watch.
        self._quiet = {k: v for k, v in self._quiet.items() if k in current}
        self._routes = {k: v for k, v in self._routes.items() if k in current}

        for contact in favorites:
            key = contact.public_key
            last_seen = contact.last_seen
            silent_for = now - last_seen if last_seen else None
            wanted = quiet_after > 0 and (
                kinds.quiet_repeaters if contact.type in _INFRASTRUCTURE else kinds.quiet_companions
            )
            if not wanted:
                self._quiet.pop(key, None)
            elif silent_for is not None and silent_for >= quiet_after:
                if key not in self._quiet:
                    self._quiet[key] = last_seen
                    logger.info("Favorite %s not heard for %ss", key[:12], silent_for)
                    raise_alert(
                        f"{_name(contact)} has not been heard for {_describe_hours(silent_for)}",
                        level="warning",
                        details="A favorite contact has gone quiet. It may be off, out of range, "
                        "or not advertising.",
                    )
            # Not heard again when only the setting changed.
            elif key in self._quiet and self._quiet.pop(key) != last_seen:
                raise_alert(f"{_name(contact)} is back: heard again", level="ok")

            route = _route(contact)
            if key in self._routes:
                old = self._routes[key]
                if kinds.new_routes and old is not None and route is not None and route != old:
                    raise_alert(
                        f"New route to {_name(contact)}",
                        level="ok",
                        details=f"Was {old or 'direct'}, now {route or 'direct'} "
                        f"({contact.direct_path_len} hop"
                        f"{'s' if contact.direct_path_len != 1 else ''}).",
                    )
            if route is not None or key not in self._routes:
                self._routes[key] = route

    async def _loop(self) -> None:
        await asyncio.sleep(STARTUP_DELAY_SECONDS)
        while True:
            try:
                await self.check_once()
            except Exception:
                logger.exception("Favorite watch check failed")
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


favorite_watch_monitor = FavoriteWatchMonitor()
