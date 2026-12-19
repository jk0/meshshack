"""Deleting your own sent messages (DELETE /api/messages/{id})."""

import time
from unittest.mock import patch

import pytest
from fastapi import HTTPException

from app.repository import ChannelRepository, MessageRepository, RawPacketRepository
from app.routers.messages import delete_message
from app.services.message_send import _is_message_acked

CHAN_KEY = "AA" * 16


async def _make_message(*, outgoing: bool, text: str = "Me: hello") -> int:
    await ChannelRepository.upsert(key=CHAN_KEY, name="#test")
    now = int(time.time())
    msg_id = await MessageRepository.create(
        msg_type="CHAN",
        text=text,
        conversation_key=CHAN_KEY,
        sender_timestamp=now,
        received_at=now,
        outgoing=outgoing,
    )
    assert msg_id is not None
    return msg_id


@pytest.mark.asyncio
async def test_deletes_own_message_and_broadcasts(test_db):
    msg_id = await _make_message(outgoing=True)

    with patch("app.routers.messages.broadcast_event") as broadcast:
        result = await delete_message(msg_id)

    assert result == {"status": "ok", "message_id": msg_id}
    assert await MessageRepository.get_by_id(msg_id) is None
    broadcast.assert_called_once_with(
        "message_deleted",
        {"message_id": msg_id, "type": "CHAN", "conversation_key": CHAN_KEY},
        realtime=False,
    )


@pytest.mark.asyncio
async def test_refuses_messages_from_others(test_db):
    msg_id = await _make_message(outgoing=False, text="Bob: hi")

    with pytest.raises(HTTPException) as exc:
        await delete_message(msg_id)

    assert exc.value.status_code == 409
    assert await MessageRepository.get_by_id(msg_id) is not None


@pytest.mark.asyncio
async def test_missing_message_is_404(test_db):
    with pytest.raises(HTTPException) as exc:
        await delete_message(999_999)
    assert exc.value.status_code == 404


@pytest.mark.asyncio
async def test_linked_raw_packets_are_removed_not_returned_for_redecryption(test_db):
    """Unlinking would put the echo packet back in the undecrypted pool, and
    historical decryption would recreate the deleted message."""
    msg_id = await _make_message(outgoing=True)
    packet_id, _ = await RawPacketRepository.create(b"\x15\x00echo-of-my-message", int(time.time()))
    await RawPacketRepository.mark_decrypted(packet_id, msg_id)
    undecrypted_before = await RawPacketRepository.get_undecrypted_count()

    with patch("app.routers.messages.broadcast_event"):
        await delete_message(msg_id)

    assert await RawPacketRepository.get_undecrypted_count() == undecrypted_before
    remaining = [pid async for pid, _data, _ts in RawPacketRepository.stream_all_undecrypted()]
    assert packet_id not in remaining


@pytest.mark.asyncio
async def test_dm_retries_stop_once_the_message_is_deleted(test_db):
    msg_id = await _make_message(outgoing=True)
    assert await _is_message_acked(message_id=msg_id) is False

    with patch("app.routers.messages.broadcast_event"):
        await delete_message(msg_id)

    assert await _is_message_acked(message_id=msg_id) is True
