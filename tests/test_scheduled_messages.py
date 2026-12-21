"""Scheduled messages: sent when due, repeated, skipped when far too late."""

from datetime import datetime
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException

from app.models import ContactUpsert
from app.repository import ChannelRepository, ContactRepository, ScheduledMessageRepository
from app.repository.scheduled_messages import ScheduledMessage
from app.services import scheduled_messages as sched

CHAN = "AB" * 16
NOW = 1_800_000_000
PERSON = "ab" * 32


async def _schedule(next_at: int, repeat: str = "once"):
    return await ScheduledMessageRepository.create(
        conversation_type="channel",
        conversation_key=CHAN,
        text="Net check-in",
        next_at=next_at,
        repeat=repeat,  # type: ignore[arg-type]
    )


@pytest.mark.asyncio
async def test_one_off_is_sent_then_removed(test_db):
    await _schedule(NOW - 5)
    with patch.object(sched, "_send", new=AsyncMock()) as send:
        await sched.run_due(NOW)
    send.assert_awaited_once()
    assert await ScheduledMessageRepository.list_all() == []


@pytest.mark.asyncio
async def test_not_yet_due_is_left_alone(test_db):
    await _schedule(NOW + 60)
    with patch.object(sched, "_send", new=AsyncMock()) as send:
        await sched.run_due(NOW)
    send.assert_not_awaited()


@pytest.mark.asyncio
async def test_daily_repeat_moves_to_the_next_day(test_db):
    made = await _schedule(NOW - 5, repeat="daily")
    with patch.object(sched, "_send", new=AsyncMock()):
        await sched.run_due(NOW)
    [after] = await ScheduledMessageRepository.list_all()
    assert after.id == made.id
    assert after.next_at == NOW - 5 + 86400
    assert after.last_sent_at == NOW
    assert after.last_error is None


@pytest.mark.asyncio
async def test_far_too_late_is_skipped_not_sent(test_db):
    await ChannelRepository.upsert(key=CHAN, name="#local")
    await _schedule(NOW - 3 * 3600, repeat="weekly")
    with (
        patch.object(sched, "_send", new=AsyncMock()) as send,
        patch("app.websocket.broadcast_error") as error,
    ):
        await sched.run_due(NOW)
    send.assert_not_awaited()
    assert error.call_args.args[0] == "Scheduled message to #local was not sent"
    [after] = await ScheduledMessageRepository.list_all()
    assert after.next_at == NOW - 3 * 3600 + 7 * 86400
    assert after.last_error and after.last_error.startswith("Missed")


@pytest.mark.asyncio
async def test_failed_send_is_retried_while_there_is_time(test_db):
    await _schedule(NOW - 5)
    failing = AsyncMock(side_effect=HTTPException(status_code=503, detail="Radio not connected"))
    with patch.object(sched, "_send", new=failing), patch("app.websocket.broadcast_error") as error:
        await sched.run_due(NOW)
    error.assert_not_called()
    assert len(await ScheduledMessageRepository.list_all()) == 1


def test_a_repeat_keeps_its_local_time_across_clock_changes():
    zone = ZoneInfo("America/Chicago")

    def at(*when: int) -> int:
        return int(datetime(*when, tzinfo=zone).timestamp())

    def following(first: int, now: int, repeat: str = "daily") -> int | None:
        return sched.next_occurrence(
            ScheduledMessage(
                id=1,
                conversation_type="channel",
                conversation_key=CHAN,
                text="net",
                next_at=first,
                repeat=repeat,  # type: ignore[arg-type]
                created_at=first,
                timezone="America/Chicago",
            ),
            now,
        )

    # Clocks went forward on March 8 and back on November 1, 2026.
    assert following(at(2026, 3, 7, 19, 0), at(2026, 3, 7, 19, 0)) == at(2026, 3, 8, 19, 0)
    assert following(at(2026, 10, 31, 19, 0), at(2026, 10, 31, 19, 1)) == at(2026, 11, 1, 19, 0)
    weekly = following(at(2026, 10, 28, 19, 0), at(2026, 10, 28, 19, 0), "weekly")
    assert weekly == at(2026, 11, 4, 19, 0)
    # After weeks offline it is still in the future, and still at 19:00.
    late = at(2026, 11, 20, 18, 59)
    assert following(at(2026, 10, 1, 19, 0), late) == at(2026, 11, 20, 19, 0)
    # March 8 has no 02:30.
    assert following(at(2026, 3, 7, 2, 30), at(2026, 3, 7, 2, 30)) == at(2026, 3, 9, 2, 30)


def test_next_occurrence_catches_up_past_missed_repeats():
    item = ScheduledMessage(
        id=1,
        conversation_type="channel",
        conversation_key=CHAN,
        text="x",
        next_at=NOW,
        repeat="daily",
        created_at=NOW,
    )
    assert sched.next_occurrence(item, NOW + 3 * 86400 + 10) == NOW + 4 * 86400
    assert sched.next_occurrence(item.model_copy(update={"repeat": "once"}), NOW) is None


@pytest.mark.asyncio
async def test_create_checks_time_target_and_length(test_db):
    import time

    from app.routers.scheduled_messages import (
        ScheduledMessageCreate,
        create_scheduled_message,
        delete_scheduled_message,
    )

    soon = int(time.time()) + 3600

    def request(**overrides):
        values = {
            "conversation_type": "channel",
            "conversation_key": CHAN.lower(),
            "text": "  Net check-in  ",
            "send_at": soon,
            "repeat": "weekly",
        }
        values.update(overrides)
        return ScheduledMessageCreate(**values)

    with pytest.raises(HTTPException) as missing:
        await create_scheduled_message(request())
    assert missing.value.status_code == 404

    await ChannelRepository.upsert(key=CHAN, name="#local")
    with pytest.raises(HTTPException):
        await create_scheduled_message(request(send_at=soon - 2 * 86400))
    with pytest.raises(HTTPException):
        await create_scheduled_message(request(text="x" * 500))

    with pytest.raises(HTTPException):
        await create_scheduled_message(request(timezone="Mars/Olympus"))

    made = await create_scheduled_message(request(timezone="America/Chicago"))
    assert (made.conversation_key, made.text, made.repeat) == (CHAN, "Net check-in", "weekly")
    assert made.timezone == "America/Chicago"
    assert (await delete_scheduled_message(made.id))["status"] == "ok"
    with pytest.raises(HTTPException):
        await delete_scheduled_message(made.id)


async def _wait_for(contact_heard_at: int | None, created_at: int = NOW - 100):
    await ContactRepository.upsert(
        ContactUpsert(public_key=PERSON, name="Bo", type=1, last_seen=contact_heard_at)
    )
    with patch("app.repository.scheduled_messages.time.time", return_value=created_at):
        await ScheduledMessageRepository.create(
            conversation_type="contact",
            conversation_key=PERSON,
            text="Call me",
            next_at=NOW + 1000,
            repeat="once",
            when_heard=True,
        )


async def test_waits_until_the_contact_is_heard(test_db):
    await _wait_for(NOW - 200)
    with patch.object(sched, "_send", new=AsyncMock()) as send:
        await sched.run_due(NOW + 5000)  # never sent by the clock
        await sched.run_heard(NOW)
        send.assert_not_awaited()

        await ContactRepository.touch_last_seen(PERSON, NOW - 10)
        send.side_effect = HTTPException(status_code=503, detail="Radio not connected")
        await sched.run_heard(NOW)
        assert len(await ScheduledMessageRepository.list_all()) == 1

        # Heard, but too long ago by the time the radio is back.
        send.side_effect = None
        send.reset_mock()
        with patch.object(sched, "HEARD_WITHIN_SECONDS", 5):
            await sched.run_heard(NOW)
        send.assert_not_awaited()

        await sched.run_heard(NOW)
        send.assert_awaited_once()
    assert await ScheduledMessageRepository.list_all() == []


async def test_heard_in_the_same_second_is_sent(test_db):
    await _wait_for(NOW - 100)
    with patch.object(sched, "_send", new=AsyncMock()) as send:
        await sched.run_heard(NOW)
    send.assert_awaited_once()
    assert await ScheduledMessageRepository.list_all() == []


async def test_a_failed_send_is_reported_when_the_wait_ends(test_db):
    await _wait_for(NOW - 10)
    with (
        patch.object(
            sched,
            "_send",
            new=AsyncMock(side_effect=HTTPException(status_code=503, detail="Radio not connected")),
        ) as send,
        patch("app.websocket.broadcast_error") as error,
    ):
        await sched.run_heard(NOW)
        send.assert_awaited_once()
        error.assert_not_called()
        await sched.run_heard(NOW + 1000)
    assert error.call_args.args == ("Message to Bo was not sent", "Radio not connected")
    assert await ScheduledMessageRepository.list_all() == []


async def test_gives_up_on_a_contact_never_heard(test_db):
    await _wait_for(None)
    with (
        patch.object(sched, "_send", new=AsyncMock()) as send,
        patch("app.websocket.broadcast_error") as error,
    ):
        await sched.run_heard(NOW + 1000)
    send.assert_not_awaited()
    assert "Bo" in error.call_args.args[0]
    assert await ScheduledMessageRepository.list_all() == []


async def test_only_a_single_message_to_a_person_can_wait(test_db, client):
    await ChannelRepository.upsert(key=CHAN, name="#local")
    await ContactRepository.upsert(ContactUpsert(public_key=PERSON, name="Bo", type=1))
    await ContactRepository.upsert(ContactUpsert(public_key="cd" * 32, name="Room", type=3))
    body = {"conversation_type": "contact", "conversation_key": PERSON, "text": "Hi"}

    async def post(**extra):
        return await client.post("/api/scheduled-messages", json={**body, **extra})

    made = await post(when_heard=True)
    assert made.status_code == 200 and made.json()["when_heard"] is True
    assert (await post()).status_code == 422
    assert (await post(when_heard=True, repeat="daily")).status_code == 422
    assert (await post(when_heard=True, conversation_key="cd" * 32)).status_code == 422
    channel = {"conversation_type": "channel", "conversation_key": CHAN}
    assert (await post(when_heard=True, **channel)).status_code == 422


async def test_a_send_the_radio_did_not_confirm_is_not_repeated(test_db):
    from app.services.message_send import NO_RADIO_RESPONSE_AFTER_SEND_DETAIL as UNCONFIRMED

    await _schedule(NOW - 5)
    await _schedule(NOW - 5, repeat="daily")
    await _wait_for(NOW - 10)
    unconfirmed = AsyncMock(side_effect=HTTPException(status_code=422, detail=UNCONFIRMED))
    with (
        patch.object(sched, "_send", new=unconfirmed) as send,
        patch("app.websocket.broadcast_error") as error,
    ):
        for _ in range(2):
            await sched.run_due(NOW)
            await sched.run_heard(NOW)
    assert send.await_count == 3
    assert [c.args[0].endswith("may not have been sent") for c in error.call_args_list] == [
        True
    ] * 3
    [daily] = await ScheduledMessageRepository.list_all()
    assert daily.next_at == NOW - 5 + 86400
