"""Send scheduled messages when they fall due.

A schedule is one message for one channel or contact, sent once or repeated
daily or weekly. It goes out through the same path as a message typed in the
app (length check, pacing, delivery tracking, live update).

A message due while RemoteTerm was down, or that could not be sent (radio
offline), is retried until it is MISSED_AFTER_SECONDS late, then skipped:
sending a net check-in hours late would do more harm than good. A skipped
or failed run is reported with a toast, and a repeating schedule moves on to
its next time either way. A message the radio took without confirming is not
retried, since it may already be on the air.

Repeats keep their time of day in the time zone they were made in, across
daylight-saving changes. One without a zone steps in fixed 24 hours.

A direct message can instead wait until its contact is next heard (an advert or
a message from it), which is when it is most likely to get through.
"""

import asyncio
import logging
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException

from app.repository import ChannelRepository, ContactRepository, ScheduledMessageRepository
from app.repository.scheduled_messages import ScheduledMessage
from app.services.message_send import may_have_been_sent

logger = logging.getLogger(__name__)

CHECK_INTERVAL_SECONDS = 20
STARTUP_DELAY_SECONDS = 30
MISSED_AFTER_SECONDS = 15 * 60
# A contact heard this recently is still likely to be in reach.
HEARD_WITHIN_SECONDS = 15 * 60
REPEAT_DAYS = {"daily": 1, "weekly": 7}
_ERROR_LIMIT = 300


def _error_text(exc: Exception) -> str:
    """A short reason a send failed, for the toast when the wait runs out."""
    if isinstance(exc, HTTPException):
        detail = exc.detail
        text = detail if isinstance(detail, str) else str(detail)
    else:
        text = str(exc) or type(exc).__name__
    text = " ".join(text.split())
    if len(text) <= _ERROR_LIMIT:
        return text
    return f"{text[: _ERROR_LIMIT - 1].rstrip()}…"


def next_occurrence(schedule: ScheduledMessage, now: int) -> int | None:
    """The first repeat time after `now`, or None for a one-off."""
    days = REPEAT_DAYS.get(schedule.repeat)
    if days is None:
        return None
    elapsed = max(0, now - schedule.next_at) // (days * 86400)
    try:
        zone = ZoneInfo(schedule.timezone or "")
    except (ZoneInfoNotFoundError, ValueError, OSError):
        return schedule.next_at + (elapsed + 1) * days * 86400
    # Adding days to a local time keeps the time of day, whatever the clock did.
    # A day without that time (the clock jumps over it) is skipped: sending an
    # hour later would become the time of day kept from then on.
    first = datetime.fromtimestamp(schedule.next_at, zone).replace(fold=0)
    # A clock change inside the wait makes `elapsed` one repeat too many or too few.
    steps = max(1, elapsed)
    while True:
        upcoming = int((first + timedelta(days=steps * days)).timestamp())
        if upcoming > now and datetime.fromtimestamp(upcoming, zone).time() == first.time():
            return upcoming
        steps += 1


async def _target_name(schedule: ScheduledMessage) -> str:
    if schedule.conversation_type == "channel":
        channel = await ChannelRepository.get_by_key(schedule.conversation_key)
        return channel.name if channel else schedule.conversation_key[:8]
    contact = await ContactRepository.get_by_key(schedule.conversation_key)
    return (contact.name if contact else None) or schedule.conversation_key[:12]


async def _send(schedule: ScheduledMessage) -> None:
    from app.models import SendChannelMessageRequest, SendDirectMessageRequest
    from app.routers.messages import send_channel_message, send_direct_message

    if schedule.conversation_type == "channel":
        await send_channel_message(
            SendChannelMessageRequest(channel_key=schedule.conversation_key, text=schedule.text)
        )
    else:
        await send_direct_message(
            SendDirectMessageRequest(destination=schedule.conversation_key, text=schedule.text)
        )


async def run_due(now: int | None = None) -> None:
    from app.websocket import broadcast_error

    now = int(time.time()) if now is None else now
    for schedule in await ScheduledMessageRepository.get_due(now):
        late = now - schedule.next_at
        error: str | None = None
        sent = unconfirmed = False
        if late > MISSED_AFTER_SECONDS:
            error = "Missed: it was due while the message could not be sent"
        else:
            try:
                await _send(schedule)
                sent = True
            except HTTPException as exc:
                error = str(exc.detail)
                unconfirmed = may_have_been_sent(exc)
            except Exception as exc:  # keep the scheduler alive
                logger.exception("Scheduled message %d failed", schedule.id)
                error = str(exc) or type(exc).__name__
            if error and not unconfirmed and late <= MISSED_AFTER_SECONDS - CHECK_INTERVAL_SECONDS:
                # Still time to try again (the radio may reconnect).
                logger.info("Scheduled message %d not sent yet: %s", schedule.id, error)
                continue

        if error:
            name = await _target_name(schedule)
            outcome = "may not have been sent" if unconfirmed else "was not sent"
            broadcast_error(f"Scheduled message to {name} {outcome}", error)
        upcoming = next_occurrence(schedule, now)
        if upcoming is None:
            await ScheduledMessageRepository.delete(schedule.id)
        else:
            await ScheduledMessageRepository.record_run(
                schedule.id, next_at=upcoming, sent_at=now if sent else None, error=error
            )


async def run_heard(now: int | None = None) -> None:
    """Send what was waiting for a contact that has been heard since."""
    from app.websocket import broadcast_error

    now = int(time.time()) if now is None else now
    for schedule, heard_at in await ScheduledMessageRepository.get_waiting():
        if now >= schedule.next_at:
            name = await _target_name(schedule)
            # The deadline is checked before another try, so this is the error
            # from the previous attempt, when there was one.
            reason = schedule.last_error or "Not heard in time"
            await ScheduledMessageRepository.delete(schedule.id)
            broadcast_error(f"Message to {name} was not sent", reason)
            continue
        # Heard in the same second the wait was created still counts.
        # An older last_seen is from before the message was waiting.
        if heard_at < schedule.created_at or now - heard_at > HEARD_WITHIN_SECONDS:
            continue
        try:
            await _send(schedule)
        except Exception as exc:  # radio away: try again while the contact is near
            detail = _error_text(exc)
            if may_have_been_sent(exc):
                name = await _target_name(schedule)
                await ScheduledMessageRepository.delete(schedule.id)
                broadcast_error(f"Message to {name} may not have been sent", detail)
                continue
            logger.info("Message %d for a heard contact not sent yet: %s", schedule.id, detail)
            await ScheduledMessageRepository.note_error(schedule.id, detail)
            continue
        await ScheduledMessageRepository.delete(schedule.id)


class ScheduledMessageSender:
    def __init__(self) -> None:
        self._task: asyncio.Task | None = None

    async def _loop(self) -> None:
        await asyncio.sleep(STARTUP_DELAY_SECONDS)
        while True:
            for run in (run_due, run_heard):
                try:
                    await run()
                except Exception:
                    logger.exception("Scheduled message check failed")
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


scheduled_message_sender = ScheduledMessageSender()
