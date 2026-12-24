"""Battery forecast from stored telemetry, and its low-battery alert."""

import math
from unittest.mock import patch

import pytest

from app.models import ContactUpsert
from app.repository import AppSettingsRepository, ContactRepository, RepeaterTelemetryRepository
from app.services.battery_forecast import DAY, BatteryMonitor, charge_percent, forecast

NOW = 1_800_000_000
KEY = "ab" * 32


def _series(volts_at, days=7, step=3 * 3600):
    """Readings every `step` seconds; volts_at takes days before now."""
    return [(NOW - ago, volts_at(ago / DAY)) for ago in range(days * DAY - step, -1, -step)]


def test_charge_follows_the_cell_curve():
    assert charge_percent(4.3) == 100
    assert charge_percent(3.72) == pytest.approx(50)
    assert charge_percent(3.0) == 0


def test_steady_draining_and_charging():
    assert forecast(_series(lambda ago: 4.18), NOW).status == "steady"

    draining = forecast(_series(lambda ago: 3.6 + 0.04 * ago), NOW)
    assert draining.status == "draining"
    assert not draining.recharges
    assert draining.percent == 37
    # About 4.4% a day from about 37%.
    assert 7 < (draining.days_left or 0) < 11

    charging = forecast(_series(lambda ago: 4.0 - 0.04 * ago), NOW)
    assert charging.status == "charging"
    assert charging.days_left is None


def test_solar_swing_is_not_a_trend_but_a_losing_one_is():
    def swing(ago):
        return 0.08 * math.sin(2 * math.pi * ago)

    level = forecast(_series(lambda ago: 3.9 + swing(ago)), NOW)
    assert level.status == "steady"
    assert level.recharges

    losing = forecast(_series(lambda ago: 3.6 + 0.04 * ago + swing(ago)), NOW)
    assert losing.status == "draining"
    assert losing.recharges


@pytest.mark.parametrize(
    "samples",
    [
        [],
        [(NOW - 60, 0.0)],  # no battery attached
        _series(lambda ago: 3.8 + 0.05 * ago, days=2),  # too short
        [(ts - 3 * DAY, v) for ts, v in _series(lambda ago: 3.8 + 0.05 * ago)],  # stale
        _series(lambda ago: 3.28 + 0.01 * ago),  # LiFePO4
        _series(lambda ago: 12.6 - 0.1 * (7 - ago)),  # a 12 V pack
    ],
)
def test_no_forecast_without_enough_to_go_on(samples):
    result = forecast(samples, NOW)
    assert result.status == "unknown"
    assert result.reason
    assert result.days_left is None


async def _store(db, samples):
    async with db.tx() as conn:
        await conn.execute("DELETE FROM repeater_telemetry_history")
    with patch("app.repository.telemetry_history.time.time", return_value=NOW):
        for ts, volts in samples:
            await RepeaterTelemetryRepository.record(KEY, ts, {"battery_volts": volts})


@pytest.mark.asyncio
async def test_alerts_once_and_again_after_recovery(test_db):
    await ContactRepository.upsert(ContactUpsert(public_key=KEY, name="Ridge", type=2))
    monitor = BatteryMonitor()

    async def check():
        with patch("app.services.battery_forecast.raise_alert") as alert:
            await monitor.check_once(NOW)
        return [c.args[0] for c in alert.call_args_list]

    low = _series(lambda ago: 3.35 + 0.06 * ago)
    await _store(test_db, low)
    assert await check() == []  # not tracked

    await AppSettingsRepository.update(
        tracked_telemetry_repeaters=[KEY], alert_kinds={"battery": False}
    )
    assert await check() == []  # turned off

    await AppSettingsRepository.update(alert_kinds={})
    (message,) = await check()
    assert message.startswith("Ridge may run out of battery in about ")
    assert await check() == []

    await _store(test_db, _series(lambda ago: 4.1))
    assert await check() == []
    await _store(test_db, low)
    assert len(await check()) == 1


@pytest.mark.asyncio
async def test_forecast_endpoint(test_db, client):
    await ContactRepository.upsert(ContactUpsert(public_key=KEY, name="Ridge", type=2))
    response = await client.get(f"/api/contacts/{KEY}/repeater/battery-forecast")
    assert response.status_code == 200
    assert response.json()["status"] == "unknown"

    await ContactRepository.upsert(ContactUpsert(public_key="cd" * 32, name="Al", type=1))
    response = await client.get(f"/api/contacts/{'cd' * 32}/repeater/battery-forecast")
    assert response.status_code == 400
