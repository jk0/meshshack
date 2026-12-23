"""The mesh report and its optional scheduled notification."""

from datetime import datetime
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import pytest

from app.fanout.apprise_mod import AppriseModule
from app.models import ContactUpsert, DigestSettings
from app.repository import (
    AppSettingsRepository,
    ChannelRepository,
    ContactAdvertPathRepository,
    ContactRepository,
    MessageRepository,
)
from app.services.digest import DAY, DigestSender, compute_report, last_due, report_text

NOW = 1_800_000_000
CHAN = "AB" * 16


async def _contact(key: str, name: str, *, first: int, last: int, kind: int = 2) -> str:
    public_key = key * 32
    await ContactRepository.upsert(
        ContactUpsert(
            public_key=public_key,
            name=name,
            type=kind,
            first_seen=NOW - first,
            last_seen=NOW - last,
        )
    )
    return public_key


async def _heard(public_key: str, path: str, first: int, last: int, times: int) -> None:
    for i in range(times):
        at = NOW - first if i == 0 else NOW - last
        await ContactAdvertPathRepository.record_observation(public_key, path, at)


@pytest.mark.asyncio
async def test_report_lists_what_changed(test_db):
    await ChannelRepository.upsert(key=CHAN, name="#local")
    for i, age in enumerate((DAY, 2 * DAY, 3 * DAY, 9 * DAY)):
        await MessageRepository.create(
            msg_type="CHAN",
            text="Al: @[N0CALL] hi" if i == 0 else f"Al: hi {i}",
            conversation_key=CHAN,
            sender_timestamp=NOW - age,
            received_at=NOW - age,
            sender_name="Al",
        )
    await _contact("aa", "Ridge", first=2 * DAY, last=60)

    # Heard for weeks, then silent since day 5.
    lost = await _contact("bb", "Hilltop", first=60 * DAY, last=5 * DAY)
    await _heard(lost, "01", 60 * DAY, 5 * DAY, 6)
    # Came through once: not missed.
    passing = await _contact("cc", "Mobile", first=5 * DAY + 60, last=5 * DAY)
    await _heard(passing, "01", 5 * DAY + 60, 5 * DAY, 1)
    # Its short route stopped being heard before this week; a longer one took over.
    moved = await _contact("dd", "Tower", first=60 * DAY, last=60)
    await _heard(moved, "0102", 60 * DAY, 9 * DAY, 4)
    await _heard(moved, "01020304", 4 * DAY, 60, 4)
    # A longer route appeared but the short one is still in use: no change.
    same = await _contact("ee", "Base", first=60 * DAY, last=60)
    await _heard(same, "01", 60 * DAY, 60, 4)
    await _heard(same, "010203", 4 * DAY, 60, 4)

    with patch("app.routers.messages.current_radio_name", return_value="N0CALL"):
        report = await compute_report(7, NOW)

    assert (report.channel_messages, report.channel_messages_before) == (3, 1)
    assert report.mentions == 1
    assert [(c.name, c.count) for c in report.top_channels] == [("#local", 3)]
    assert "Ridge" in [n.name for n in report.new_nodes]
    assert [n.name for n in report.quiet_nodes] == ["Hilltop"]
    assert [(r.name, r.before, r.after) for r in report.route_changes] == [("Tower", 2, 4)]

    title, body = report_text(report)
    assert title == "Your mesh this week"
    assert "3 channel messages (1 the week before), most in #local" in body
    assert "Gone quiet: Hilltop" in body

    daily_title, daily_body = report_text(report.model_copy(update={"days": 1}))
    assert daily_title == "Your mesh today"
    assert "Gone quiet" not in daily_body


def _at(text: str) -> int:
    zone = ZoneInfo("America/New_York")
    return int(datetime.fromisoformat(text).replace(tzinfo=zone).timestamp())


def test_when_a_digest_is_due():
    daily = DigestSettings(mode="daily", time="08:00", timezone="America/New_York")
    assert last_due(daily, _at("2026-12-21T08:00")) == _at("2026-12-21T08:00")
    assert last_due(daily, _at("2026-12-21T07:59")) == _at("2026-12-20T08:00")

    sunday = daily.model_copy(update={"mode": "weekly", "weekday": 6})
    assert last_due(sunday, _at("2026-12-21T12:00")) == _at("2026-12-20T08:00")  # a Monday
    assert last_due(sunday, _at("2026-12-20T07:00")) == _at("2026-12-13T08:00")
    assert last_due(DigestSettings(), _at("2026-12-21T08:00")) is None


@pytest.mark.asyncio
async def test_sends_once_when_due_and_only_when_turned_on(test_db):
    sender = DigestSender()
    due = _at("2026-12-21T08:00")
    with patch("app.services.digest.send_digest", new=AsyncMock()) as send:
        assert not await sender.check_once(due)

        schedule = DigestSettings(mode="daily", timezone="America/New_York")
        await AppSettingsRepository.update(digest=schedule.model_dump())
        assert not await sender.check_once(due - 60)
        assert await sender.check_once(due + 20)
        assert not await sender.check_once(due + 50)
        assert not await sender.check_once(due + DAY + 2 * 3600)  # down at the time: too late now
        assert await sender.check_once(due + 2 * DAY + 60)
    assert [c.args for c in send.await_args_list] == [(1,), (1,)]


@pytest.mark.asyncio
async def test_turning_it_on_waits_for_the_next_time(test_db, client):
    response = await client.patch("/api/settings", json={"digest": {"mode": "daily"}})
    assert response.status_code == 200
    assert response.json()["digest"]["mode"] == "daily"
    assert response.json()["digest_last_sent"] > 0
    bad = await client.patch("/api/settings", json={"digest": {"mode": "daily", "timezone": "X/Y"}})
    assert bad.status_code == 400


@pytest.mark.asyncio
async def test_integrations_get_it_with_alerts_on_even_in_quiet_hours(test_db):
    module = AppriseModule("m", {"urls": "json://localhost", "alerts": True})
    with (
        patch("app.fanout.apprise_mod.quiet_now", new=AsyncMock(return_value=True)),
        patch.object(module, "_deliver", new=AsyncMock()) as deliver,
    ):
        await module.on_alert({"message": "Your mesh today\n3 messages", "level": "info"})
    assert deliver.await_args.args[1] == "Your mesh today\n3 messages"


@pytest.mark.asyncio
async def test_report_endpoint(test_db, client):
    response = await client.get("/api/statistics/report", params={"days": 7})
    assert response.status_code == 200
    assert response.json()["new_count"] == 0
