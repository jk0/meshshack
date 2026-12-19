"""POST /api/messages/{id}/mark-unread moves the read point back to a message."""

import pytest
from fastapi import HTTPException

from app.repository import ChannelRepository, ContactRepository, MessageRepository
from app.routers.messages import mark_unread_from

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

    result = await mark_unread_from(second)

    assert result["state_key"] == f"channel-{CHAN}"
    assert result["last_read_at"] == 1009
    assert result["unread_count"] == 2  # two and four; our own message never counts
    assert (await ChannelRepository.get_by_key(CHAN)).last_read_at == 1009
    unreads = await MessageRepository.get_unread_counts()
    assert unreads["counts"][f"channel-{CHAN}"] == 2


@pytest.mark.asyncio
async def test_dm_unread_from_message(test_db):
    from app.models import ContactUpsert

    key = "cd" * 32
    await ContactRepository.upsert(ContactUpsert(public_key=key, name="Al", type=1))
    msg_id = await MessageRepository.create(
        msg_type="PRIV", text="hi", conversation_key=key, sender_timestamp=2000, received_at=2000
    )
    assert msg_id is not None

    result = await mark_unread_from(msg_id)

    assert result == {
        "status": "ok",
        "state_key": f"contact-{key}",
        "last_read_at": 1999,
        "unread_count": 1,
    }


@pytest.mark.asyncio
async def test_missing_message(test_db):
    with pytest.raises(HTTPException) as exc:
        await mark_unread_from(999)
    assert exc.value.status_code == 404
