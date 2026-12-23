"""Quiet hours: what is held, what gets through, and the summary afterwards."""

import asyncio
from datetime import datetime
from unittest.mock import AsyncMock, patch

import pytest

from app.fanout.apprise_mod import AppriseModule
from app.models import ContactUpsert, QuietHours
from app.push.manager import PushManager
from app.repository import AppSettingsRepository, ContactRepository
from app.repository.fanout import FanoutConfigRepository
from app.repository.quiet_digest import QuietDigestRepository
from app.services import quiet_hours
from app.services.quiet_hours import QuietDigest, holds_message, is_quiet

PERSON, REPEATER, ROOM = "aa" * 32, "bb" * 32, "cc" * 32
CHAN = "AB" * 16
OFF = {"allow_dms": False, "allow_favorites": False, "allow_mentions": False}


def _at(clock: str, offset: str = "+00:00") -> datetime:
    return datetime.fromisoformat(f"2026-12-21T{clock}:00{offset}")


async def _quiet(**changes):
    schedule = QuietHours(enabled=True, **changes)
    await AppSettingsRepository.update(quiet_hours=schedule.model_dump())


@pytest.fixture
def always_quiet(monkeypatch):
    monkeypatch.setattr(quiet_hours, "is_quiet", lambda quiet, now=None: quiet.enabled)


def _chan(text: str, **extra) -> dict:
    sender = text.split(": ", 1)[0]
    return {
        "type": "CHAN",
        "conversation_key": CHAN,
        "channel_name": "#local",
        "text": text,
        "sender_name": sender,
        **extra,
    }


def test_window_past_midnight_and_within_a_day():
    night = QuietHours(enabled=True, start="22:00", end="07:00")
    assert [is_quiet(night, _at(t)) for t in ("21:59", "22:00", "03:00", "06:59", "07:00")] == [
        False,
        True,
        True,
        True,
        False,
    ]
    nap = QuietHours(enabled=True, start="13:00", end="14:30")
    assert [is_quiet(nap, _at(t)) for t in ("12:59", "13:00", "14:30")] == [False, True, False]
    assert not is_quiet(night.model_copy(update={"enabled": False}), _at("23:00"))


def test_window_is_in_the_chosen_time_zone():
    night = QuietHours(enabled=True, timezone="America/New_York")
    assert is_quiet(night, _at("04:00"))  # 23:00 there
    assert not is_quiet(night, _at("22:30"))  # 17:30 there


@pytest.mark.asyncio
async def test_off_by_default(test_db):
    assert not (await AppSettingsRepository.get()).quiet_hours.enabled
    assert not await holds_message(_chan("Al: hello"))


@pytest.mark.asyncio
async def test_each_exception_can_be_turned_off(test_db, always_quiet):
    for key, kind in ((PERSON, 1), (REPEATER, 2), (ROOM, 3)):
        await ContactRepository.upsert(ContactUpsert(public_key=key, name=key[:4], type=kind))
    dm = {"type": "PRIV", "conversation_key": PERSON, "text": "hi"}
    from_repeater = {"type": "PRIV", "conversation_key": REPEATER, "text": "ok"}
    room_post = {"type": "PRIV", "conversation_key": ROOM, "sender_key": "dd" * 4, "text": "hi"}
    mention = _chan("Al: @[N0CALL] ping")

    with patch("app.routers.messages.current_radio_name", return_value="N0CALL"):
        await _quiet()
        assert not await holds_message(dm)
        assert not await holds_message(mention)
        assert await holds_message(_chan("Al: hello"))
        assert await holds_message(from_repeater)
        assert await holds_message(room_post)

        await _quiet(**OFF)
        assert await holds_message(dm)
        assert await holds_message(mention)


@pytest.mark.asyncio
async def test_favorites_get_through_wherever_they_write(test_db, always_quiet):
    await ContactRepository.upsert(ContactUpsert(public_key=PERSON, name="Bea", type=1))
    await ContactRepository.set_favorite(PERSON, True)
    await _quiet(**{**OFF, "allow_favorites": True})

    assert not await holds_message({"type": "PRIV", "conversation_key": PERSON, "text": "hi"})
    assert not await holds_message(
        {"type": "PRIV", "conversation_key": ROOM, "sender_key": PERSON[:8], "text": "hi"}
    )
    assert not await holds_message(_chan("Bea: hello"))
    assert await holds_message(_chan("Al: hello"))


@pytest.mark.asyncio
async def test_web_push_waits_and_then_sums_up(test_db, always_quiet, monkeypatch):
    monkeypatch.setattr(quiet_hours, "CHECK_SECONDS", 0.01)
    await AppSettingsRepository.toggle_push_conversation(f"channel-{CHAN}")
    await _quiet()
    manager = PushManager()
    deliver = AsyncMock()
    with patch.object(manager, "_deliver", new=deliver):
        await manager.dispatch_message(_chan("Al: one"))
        await manager.dispatch_message(_chan("Al: two"))
        await asyncio.sleep(0.05)
        deliver.assert_not_awaited()

        await AppSettingsRepository.update(quiet_hours=QuietHours().model_dump())
        for _ in range(100):
            if deliver.await_count:
                break
            await asyncio.sleep(0.01)
    deliver.assert_awaited_once()
    assert "2 messages during quiet hours, in #local" in deliver.await_args.args[0]


@pytest.mark.asyncio
async def test_apprise_holds_messages_and_alerts_unless_told_not_to(test_db, always_quiet):
    await _quiet()
    alert = {"message": "Ridge is low", "level": "warning"}
    for follows in (True, False):
        module = AppriseModule(
            "m", {"urls": "json://localhost", "alerts": True, "quiet_hours": follows}
        )
        deliver = AsyncMock()
        with patch.object(module, "_deliver", new=deliver):
            await module.on_message(_chan("Al: hello"))
            await module.on_alert(alert)
        assert deliver.await_count == (0 if follows else 2)
        if follows:
            assert module._quiet.summary() == (
                "1 message during quiet hours, in #local\nRidge is low"
            )
        await module.stop()


@pytest.mark.asyncio
async def test_summary_names_the_busiest_conversations():
    digest = QuietDigest(AsyncMock())
    for name, count in (("#a", 1), ("#b", 3), ("#c", 2), ("#d", 1)):
        for _ in range(count):
            await digest.add_message(
                {"type": "CHAN", "conversation_key": name, "channel_name": name}
            )
    assert digest.summary() == "7 messages during quiet hours, in #b, #c, #a and 1 more"
    await digest.stop()


@pytest.mark.asyncio
async def test_a_restart_still_sends_what_was_held(test_db, always_quiet):
    await _quiet()
    held = QuietDigest(AsyncMock(), bucket="push")
    await held.add_message({"type": "CHAN", "conversation_key": "k", "channel_name": "#local"})
    await held.add_alert("Ridge is low")
    await held.stop()

    waiting = QuietDigest(AsyncMock(), bucket="push")
    await waiting.restore()
    waiting._deliver.assert_not_awaited()
    assert "1 message during quiet hours, in #local" in waiting.summary()
    await waiting.stop()

    await AppSettingsRepository.update(quiet_hours=QuietHours().model_dump())
    deliver = AsyncMock()
    restarted = QuietDigest(deliver, bucket="push")
    await restarted.restore()
    await restarted._task
    deliver.assert_awaited_once()
    text = deliver.await_args.args[0]
    assert "1 message during quiet hours, in #local" in text
    assert "Ridge is low" in text

    again = QuietDigest(AsyncMock(), bucket="push")
    await again.restore()
    assert again._task is None


async def test_stopping_during_the_send_keeps_the_summary(test_db):
    sending = asyncio.Event()

    async def deliver(text):
        sending.set()
        await asyncio.Event().wait()

    digest = QuietDigest(deliver, bucket="push")
    await digest.add_alert("Ridge is low")
    await asyncio.wait_for(sending.wait(), 5)
    await digest.stop()

    digest._deliver = AsyncMock()
    await digest.restore()
    await digest._task
    digest._deliver.assert_awaited_once_with("Ridge is low")


async def test_an_old_or_deleted_summary_is_not_sent(test_db, always_quiet):
    await _quiet()
    held = QuietDigest(AsyncMock(), bucket="apprise:x")
    await held.add_alert("Ridge is low")
    await held.stop()
    with patch.object(quiet_hours, "STALE_SECONDS", -1):
        late = QuietDigest(AsyncMock(), bucket="apprise:x")
        await late.restore()
        assert late._task is None
    await FanoutConfigRepository.delete("x")
    assert await QuietDigestRepository.load("apprise:x") is None


async def test_settings_endpoint_checks_the_schedule(test_db, client):
    good = {"enabled": True, "start": "23:00", "end": "06:30", "timezone": "America/New_York"}
    response = await client.patch("/api/settings", json={"quiet_hours": good})
    assert response.status_code == 200
    assert response.json()["quiet_hours"] == {
        **good,
        "allow_dms": True,
        "allow_favorites": True,
        "allow_mentions": True,
    }
    for bad, status in (
        ({"timezone": "Mars/Base"}, 400),
        ({"end": "23:00"}, 400),
        ({"start": "25:00"}, 422),
    ):
        response = await client.patch("/api/settings", json={"quiet_hours": {**good, **bad}})
        assert response.status_code == status, bad
