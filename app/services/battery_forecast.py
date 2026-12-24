"""Battery forecast: how long a repeater's battery has left, from stored readings.

Voltage is turned into an estimated charge, averaged over whole days so a solar
battery's daily rise and fall cancels out, and a line is fitted through the last
week of days. Nothing is sent over the radio: the readings come from telemetry
tracking, or from opening the repeater's dashboard.

The monitor alerts once when a tracked repeater has about ALERT_DAYS left, and
again only after it has recovered. Alert state is in memory, so a restart may
repeat a current alert once.
"""

import asyncio
import logging
import time

from app.models import BatteryForecast
from app.repository import AppSettingsRepository, ContactRepository, RepeaterTelemetryRepository
from app.services.alerts import raise_alert

logger = logging.getLogger(__name__)

DAY = 86400
WINDOW_DAYS = 7
MIN_DAYS = 3
STALE_SECONDS = 2 * DAY
# Slower than this per day is noise or normal weather, not a trend.
MIN_TREND_PERCENT = 1.5
# A rise this large between two readings means something is charging it.
CHARGE_STEP_PERCENT = 3
ALERT_DAYS = 3
CLEAR_DAYS = 5
CHECK_INTERVAL_SECONDS = 60 * 60
STARTUP_DELAY_SECONDS = 240

# A single lithium-ion cell, same table as frontend/src/utils/batteryDisplay.ts.
_OCV: tuple[tuple[float, float], ...] = (
    (4.19, 100),
    (4.05, 90),
    (3.99, 80),
    (3.89, 70),
    (3.80, 60),
    (3.72, 50),
    (3.63, 40),
    (3.53, 30),
    (3.42, 20),
    (3.30, 10),
    (3.10, 0),
)
# Readings outside this are not one lithium-ion cell (or no battery at all).
_MIN_VOLTS = 2.5
_MAX_VOLTS = 4.5
# A battery never seen above this is probably LiFePO4, whose voltage barely
# moves until it is nearly empty, so it cannot be forecast.
_FLAT_CHEMISTRY_VOLTS = 3.65


def charge_percent(volts: float) -> float:
    if volts >= _OCV[0][0]:
        return 100.0
    for (high_v, high_p), (low_v, low_p) in zip(_OCV, _OCV[1:], strict=False):
        if volts >= low_v:
            return low_p + (volts - low_v) / (high_v - low_v) * (high_p - low_p)
    return 0.0


def forecast(samples: list[tuple[int, float]], now: int) -> BatteryForecast:
    """Forecast from (timestamp, volts) readings, oldest first."""
    samples = [(ts, v) for ts, v in samples if _MIN_VOLTS <= v <= _MAX_VOLTS and ts <= now]
    if not samples:
        return BatteryForecast(status="unknown", reason="No battery readings yet")
    percent = round(charge_percent(samples[-1][1]))
    if now - samples[-1][0] > STALE_SECONDS:
        return BatteryForecast(
            status="unknown", percent=percent, reason="No battery reading in the last two days"
        )
    if max(v for _, v in samples) < _FLAT_CHEMISTRY_VOLTS:
        return BatteryForecast(
            status="unknown",
            reason="The voltage has stayed low, as LiFePO4 batteries do, so it cannot be forecast",
        )

    # Days counted back from the newest reading, so each one is a full 24 hours.
    newest = samples[-1][0]
    recent = [(ts, charge_percent(v)) for ts, v in samples if (newest - ts) // DAY < WINDOW_DAYS]
    days: dict[int, list[tuple[int, float]]] = {}
    for ts, charge in recent:
        days.setdefault((newest - ts) // DAY, []).append((ts, charge))
    if len(days) < MIN_DAYS:
        return BatteryForecast(
            status="unknown",
            percent=percent,
            reason=f"Needs readings on at least {MIN_DAYS} days of the last week",
        )

    points = [
        (sum(ts for ts, _ in rows) / len(rows) / DAY, sum(c for _, c in rows) / len(rows))
        for rows in days.values()
    ]
    mean_x = sum(x for x, _ in points) / len(points)
    mean_y = sum(y for _, y in points) / len(points)
    slope = sum((x - mean_x) * (y - mean_y) for x, y in points) / sum(
        (x - mean_x) ** 2 for x, _ in points
    )
    recharges = any(
        after - before >= CHARGE_STEP_PERCENT
        for (_, before), (_, after) in zip(recent, recent[1:], strict=False)
    )
    result = BatteryForecast(
        status="steady", percent=percent, percent_per_day=round(slope, 1), recharges=recharges
    )
    if slope >= MIN_TREND_PERCENT:
        result.status = "charging"
    elif slope <= -MIN_TREND_PERCENT:
        result.status = "draining"
        # From the last day's average, so the time of day does not swing it.
        latest = sum(c for _, c in days[0]) / len(days[0])
        result.days_left = round(latest / -slope, 1)
    return result


async def get_battery_forecast(public_key: str, now: int | None = None) -> BatteryForecast:
    now = int(time.time()) if now is None else now
    rows = await RepeaterTelemetryRepository.get_history(public_key, now - 30 * DAY)
    samples = [
        (row["timestamp"], float(volts))
        for row in rows
        if isinstance(volts := row["data"].get("battery_volts"), int | float)
    ]
    return forecast(samples, now)


def _describe_days(days: float) -> str:
    if days < 1:
        return "less than a day"
    whole = round(days)
    return f"about {whole} day{'s' if whole != 1 else ''}"


class BatteryMonitor:
    def __init__(self) -> None:
        self._low: set[str] = set()
        self._task: asyncio.Task | None = None

    async def check_once(self, now: int | None = None) -> None:
        settings = await AppSettingsRepository.get()
        if not settings.alert_kinds.battery:
            self._low.clear()
            return
        tracked = settings.tracked_telemetry_repeaters
        self._low &= set(tracked)
        for key in tracked:
            result = await get_battery_forecast(key, now)
            if result.status == "unknown":
                continue  # no news either way
            left = result.days_left
            if left is not None and left <= ALERT_DAYS:
                if key in self._low:
                    continue
                self._low.add(key)
                contact = await ContactRepository.get_by_key(key)
                name = (contact.name if contact else None) or key[:12]
                logger.warning("%s battery: %.1f days left", key[:12], left)
                raise_alert(
                    f"{name} may run out of battery in {_describe_days(left)}",
                    level="warning",
                    details=f"It is at about {result.percent}% and losing "
                    f"{abs(result.percent_per_day or 0):g}% a day."
                    + (" Solar charging is not keeping up." if result.recharges else ""),
                )
            elif left is None or left > CLEAR_DAYS:
                self._low.discard(key)

    async def _loop(self) -> None:
        await asyncio.sleep(STARTUP_DELAY_SECONDS)
        while True:
            try:
                await self.check_once()
            except Exception:
                logger.exception("Battery check failed")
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


battery_monitor = BatteryMonitor()
