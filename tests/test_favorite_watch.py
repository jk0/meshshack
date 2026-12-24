"""Favorite alerts: quiet for too long, heard again, and new routes."""

from unittest.mock import patch

import pytest

from app.models import ContactUpsert
from app.repository import AppSettingsRepository, ContactRepository
from app.services.favorite_watch import FavoriteWatchMonitor

NOW = 2_000_000
KEY = "ab" * 32


async def _favorite(last_seen: int, path: str | None = None, path_len: int = -1) -> None:
    await ContactRepository.upsert(
        ContactUpsert(
            public_key=KEY,
            name="Hilltop",
            type=2,
            last_seen=last_seen,
            direct_path=path,
            direct_path_len=path_len,
        )
    )
    await ContactRepository.set_favorite(KEY, True)


async def _check(monitor: FavoriteWatchMonitor, now: int = NOW):
    with (
        patch("app.websocket.broadcast_error") as error,
        patch("app.websocket.broadcast_success") as success,
    ):
        await monitor.check_once(now)
    return [c.args[0] for c in error.call_args_list], [c.args[0] for c in success.call_args_list]


@pytest.mark.asyncio
async def test_quiet_alert_once_then_back(test_db):
    monitor = FavoriteWatchMonitor()
    await _favorite(last_seen=NOW - 25 * 3600)

    errors, _ = await _check(monitor)
    assert errors == ["Hilltop has not been heard for 25 hours"]
    assert await _check(monitor) == ([], [])  # once per quiet spell

    await _favorite(last_seen=NOW - 60)
    assert await _check(monitor) == ([], ["Hilltop is back: heard again"])


@pytest.mark.asyncio
async def test_quiet_hours_setting(test_db):
    monitor = FavoriteWatchMonitor()
    await _favorite(last_seen=NOW - 5 * 86400)

    await AppSettingsRepository.update(favorite_quiet_hours=0)
    assert await _check(monitor) == ([], [])

    await AppSettingsRepository.update(favorite_quiet_hours=200)
    errors, _ = await _check(monitor)
    assert errors == []
    errors, _ = await _check(monitor, now=NOW + 100 * 3600)
    assert errors == ["Hilltop has not been heard for 9 days"]


@pytest.mark.asyncio
async def test_route_change_between_known_routes_only(test_db):
    monitor = FavoriteWatchMonitor()
    await _favorite(last_seen=NOW, path="aa", path_len=1)
    assert await _check(monitor) == ([], [])  # first look: baseline

    await _favorite(last_seen=NOW, path=None, path_len=-1)  # lost route: not reported
    assert await _check(monitor) == ([], [])

    await _favorite(last_seen=NOW, path="bbcc", path_len=2)
    assert await _check(monitor) == ([], ["New route to Hilltop"])

    await _favorite(last_seen=NOW, path="bbcc", path_len=2)
    assert await _check(monitor) == ([], [])


@pytest.mark.asyncio
async def test_unfavorited_contacts_are_not_watched(test_db):
    monitor = FavoriteWatchMonitor()
    await _favorite(last_seen=NOW - 30 * 3600)
    await ContactRepository.set_favorite(KEY, False)
    assert await _check(monitor) == ([], [])


@pytest.mark.asyncio
async def test_changing_the_setting_does_not_say_heard_again(test_db):
    monitor = FavoriteWatchMonitor()
    await _favorite(last_seen=NOW - 25 * 3600)
    errors, _ = await _check(monitor)
    assert len(errors) == 1

    await AppSettingsRepository.update(favorite_quiet_hours=0)
    assert await _check(monitor) == ([], [])


@pytest.mark.asyncio
async def test_companions_and_repeaters_are_turned_off_apart(test_db):
    person = "cd" * 32
    await _favorite(last_seen=NOW - 25 * 3600)
    await ContactRepository.upsert(
        ContactUpsert(public_key=person, name="Al", type=1, last_seen=NOW - 25 * 3600)
    )
    await ContactRepository.set_favorite(person, True)

    async def alerts(**off):
        await AppSettingsRepository.update(alert_kinds=off)
        return (await _check(FavoriteWatchMonitor()))[0]

    assert len(await alerts()) == 2
    assert await alerts(quiet_companions=False) == ["Hilltop has not been heard for 25 hours"]
    assert await alerts(quiet_repeaters=False) == ["Al has not been heard for 25 hours"]


@pytest.mark.asyncio
async def test_turned_off_after_an_alert_stays_silent_when_heard_again(test_db):
    monitor = FavoriteWatchMonitor()
    await _favorite(last_seen=NOW - 25 * 3600)
    assert len((await _check(monitor))[0]) == 1

    await AppSettingsRepository.update(alert_kinds={"quiet_repeaters": False})
    await _favorite(last_seen=NOW)
    assert await _check(monitor) == ([], [])


@pytest.mark.asyncio
async def test_new_route_alerts_can_be_off(test_db):
    monitor = FavoriteWatchMonitor()
    await AppSettingsRepository.update(alert_kinds={"new_routes": False})
    await _favorite(last_seen=NOW, path="aa", path_len=1)
    await _check(monitor)
    await _favorite(last_seen=NOW, path="bbcc", path_len=2)
    assert await _check(monitor) == ([], [])


@pytest.mark.asyncio
async def test_alert_kinds_are_saved_through_the_api(test_db):
    from app.models import AlertKinds
    from app.routers.settings import AppSettingsUpdate, update_settings

    assert (await AppSettingsRepository.get()).alert_kinds == AlertKinds()  # all on
    saved = await update_settings(AppSettingsUpdate(alert_kinds=AlertKinds(battery=False)))
    assert saved.alert_kinds == AlertKinds(battery=False)
