"""POST /api/messages/{id}/mark-unread moves the read point back to a message."""

from unittest.mock import patch

import pytest
from fastapi import HTTPException

from app.repository import ChannelRepository, ContactRepository, MessageRepository
from app.routers.messages import get_dm_retries, mark_unread_from

CHAN = "AB" * 16


async def _chan_message(text: str, at: int, outgoing: bool = False) -> int:
    msg_id = await MessageRepository.create(
        msg_type="CHAN",
        text=text,
        conversation_key=CHAN,
        sender_timestamp=at,
        received_at=at,
        outgoing=outgoing,
    )
    assert msg_id is not None
    return msg_id


@pytest.mark.asyncio
async def test_channel_unread_from_message(test_db):
    await ChannelRepository.upsert(key=CHAN, name="#local")
    await _chan_message("Al: one", 1000)
    second = await _chan_message("Al: two", 1010)
    await _chan_message("me: three", 1020, outgoing=True)
    await _chan_message("Bo: four", 1030)
    await ChannelRepository.update_last_read_at(CHAN, 5000)

    with patch("app.services.read_state.broadcast_read_state") as broadcast:
        result = await mark_unread_from(second)

    assert result["state_key"] == f"channel-{CHAN}"
    assert result["last_read_at"] == 1009
    assert result["unread_count"] == 2  # two and four; our own message never counts
    assert (await ChannelRepository.get_by_key(CHAN)).last_read_at == 1009
    unreads = await MessageRepository.get_unread_counts()
    assert unreads["counts"][f"channel-{CHAN}"] == 2
    broadcast.assert_called_once_with(
        f"channel-{CHAN}", 1009, unread_from_id=second, unread_count=2
    )


@pytest.mark.asyncio
async def test_dm_unread_from_message(test_db):
    from app.models import ContactUpsert

    key = "cd" * 32
    await ContactRepository.upsert(ContactUpsert(public_key=key, name="Al", type=1))
    msg_id = await MessageRepository.create(
        msg_type="PRIV", text="hi", conversation_key=key, sender_timestamp=2000, received_at=2000
    )
    assert msg_id is not None

    with patch("app.services.read_state.broadcast_read_state") as broadcast:
        result = await mark_unread_from(msg_id)

    assert result == {
        "status": "ok",
        "state_key": f"contact-{key}",
        "last_read_at": 1999,
        "unread_from_id": msg_id,
        "unread_count": 1,
    }
    broadcast.assert_called_once_with(f"contact-{key}", 1999, unread_from_id=msg_id, unread_count=1)


@pytest.mark.asyncio
async def test_same_second_unread_starts_at_the_chosen_message(test_db):
    await ChannelRepository.upsert(key=CHAN, name="#local")
    earlier = await _chan_message("Al: earlier", 1500)
    chosen = await _chan_message("Al: chosen", 1500)
    await _chan_message("Bo: later", 1500)
    await _chan_message("me: mine", 1500, outgoing=True)
    await _chan_message("Cy: after", 1501)
    await ChannelRepository.update_last_read_at(CHAN, 5000)

    with patch("app.services.read_state.broadcast_read_state"):
        result = await mark_unread_from(chosen)

    # chosen, later, and the next second. The earlier row and our own stay read.
    assert result["unread_count"] == 3
    unreads = await MessageRepository.get_unread_counts()
    assert unreads["counts"][f"channel-{CHAN}"] == 3
    assert unreads["first_unread_ids"][f"channel-{CHAN}"] == chosen

    # Clearing the id, with the cursor still on the second before, counts the
    # earlier row again.
    await ChannelRepository.update_last_read_at(CHAN, 1499)
    unreads = await MessageRepository.get_unread_counts()
    assert unreads["counts"][f"channel-{CHAN}"] == 4
    assert unreads["first_unread_ids"][f"channel-{CHAN}"] == earlier


@pytest.mark.asyncio
async def test_dm_same_second_unread_starts_at_the_chosen_message(test_db):
    from app.models import ContactUpsert

    key = "cd" * 32
    await ContactRepository.upsert(ContactUpsert(public_key=key, name="Al", type=1))
    earlier = await MessageRepository.create(
        msg_type="PRIV",
        text="earlier",
        conversation_key=key,
        sender_timestamp=2000,
        received_at=2000,
    )
    chosen = await MessageRepository.create(
        msg_type="PRIV",
        text="chosen",
        conversation_key=key,
        sender_timestamp=2000,
        received_at=2000,
    )
    assert earlier is not None and chosen is not None
    await ContactRepository.update_last_read_at(key, 5000)

    with patch("app.services.read_state.broadcast_read_state"):
        result = await mark_unread_from(chosen)

    assert result["unread_count"] == 1
    unreads = await MessageRepository.get_unread_counts()
    assert unreads["counts"][f"contact-{key}"] == 1
    assert unreads["first_unread_ids"][f"contact-{key}"] == chosen


@pytest.mark.asyncio
async def test_missing_message(test_db):
    with pytest.raises(HTTPException) as exc:
        await mark_unread_from(999)
    assert exc.value.status_code == 404


@pytest.mark.asyncio
async def test_dm_retries_lists_messages_still_being_retried(test_db):
    from app.services.message_send import _dm_retries_in_flight

    _dm_retries_in_flight.clear()
    assert await get_dm_retries() == {"max_attempts": 3, "retries": {}}
    _dm_retries_in_flight[42] = 2
    try:
        assert await get_dm_retries() == {"max_attempts": 3, "retries": {"42": 2}}
    finally:
        _dm_retries_in_flight.clear()


@pytest.mark.asyncio
async def test_channel_unread_from_newest_received_message(test_db):
    from app.routers.channels import mark_channel_unread

    await ChannelRepository.upsert(key=CHAN, name="#local")
    await _chan_message("Al: one", 1000)
    newest = await _chan_message("Al: two", 1010)
    await _chan_message("me: three", 1020, outgoing=True)
    await ChannelRepository.update_last_read_at(CHAN, 5000)

    with patch("app.services.read_state.broadcast_read_state") as broadcast:
        result = await mark_channel_unread(CHAN)

    assert (result["unread_from_id"], result["unread_count"]) == (newest, 1)
    unreads = await MessageRepository.get_unread_counts()
    assert unreads["counts"][f"channel-{CHAN}"] == 1
    broadcast.assert_called_once_with(
        f"channel-{CHAN}", 1009, unread_from_id=newest, unread_count=1
    )


@pytest.mark.asyncio
async def test_unread_skips_blocked_senders(test_db):
    from app.repository import AppSettingsRepository
    from app.routers.channels import mark_channel_unread

    await ChannelRepository.upsert(key=CHAN, name="#local")
    shown = await _chan_message("Al: one", 1000)
    for at in (1010, 1020):
        assert await MessageRepository.create(
            msg_type="CHAN",
            text="Spam: buy",
            conversation_key=CHAN,
            sender_timestamp=at,
            received_at=at,
            sender_name="Spam",
        )
    await AppSettingsRepository.update(blocked_names=["Spam"])
    await ChannelRepository.update_last_read_at(CHAN, 5000)

    with patch("app.services.read_state.broadcast_read_state"):
        result = await mark_channel_unread(CHAN)

    # Agrees with the badge, which leaves blocked senders out.
    assert (result["unread_from_id"], result["unread_count"]) == (shown, 1)
    unreads = await MessageRepository.get_unread_counts(blocked_names=["Spam"])
    assert unreads["counts"][f"channel-{CHAN}"] == 1


@pytest.mark.asyncio
async def test_contact_unread_needs_a_received_message(test_db):
    from app.models import ContactUpsert
    from app.routers.contacts import mark_contact_unread

    key = "cd" * 32
    await ContactRepository.upsert(ContactUpsert(public_key=key, name="Al", type=1))
    await MessageRepository.create(
        msg_type="PRIV",
        text="mine",
        conversation_key=key,
        sender_timestamp=2000,
        received_at=2000,
        outgoing=True,
    )
    with pytest.raises(HTTPException) as exc:
        await mark_contact_unread(key)
    assert exc.value.status_code == 409

    received = await MessageRepository.create(
        msg_type="PRIV", text="hi", conversation_key=key, sender_timestamp=2001, received_at=2001
    )
    with patch("app.services.read_state.broadcast_read_state"):
        result = await mark_contact_unread(key)
    assert (result["state_key"], result["unread_from_id"]) == (f"contact-{key}", received)
