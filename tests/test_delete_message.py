"""Deleting your own sent messages (DELETE /api/messages/{id})."""

import time
from unittest.mock import patch

import pytest
from fastapi import HTTPException

from app.decoder import DecryptedDirectMessage
from app.repository import ChannelRepository, MessageRepository, RawPacketRepository
from app.routers.messages import delete_message
from app.services.message_send import _is_message_acked
from app.services.messages import (
    create_dm_message_from_decrypted,
    create_message_from_decrypted,
)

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


async def _hear_channel_copy(text: str, sent_at: int) -> int | None:
    packet_id, _ = await RawPacketRepository.create(b"\x15\x00late-repeat", sent_at)
    return await create_message_from_decrypted(
        packet_id=packet_id,
        channel_key=CHAN_KEY,
        sender="Me",
        message_text=text.removeprefix("Me: "),
        timestamp=sent_at,
        broadcast_fn=lambda *args, **kwargs: None,
    )


@pytest.mark.asyncio
async def test_a_late_repeat_does_not_bring_a_deleted_channel_message_back(test_db):
    msg_id = await _make_message(outgoing=True)
    msg = await MessageRepository.get_by_id(msg_id)
    assert msg is not None and msg.sender_timestamp is not None
    with patch("app.routers.messages.broadcast_event"):
        await delete_message(msg_id)
    undecrypted_before = await RawPacketRepository.get_undecrypted_count()

    assert await _hear_channel_copy(msg.text, msg.sender_timestamp) is None
    assert await MessageRepository.get_all(msg_type="CHAN", conversation_key=CHAN_KEY) == []
    # Nor can decrypting old packets find it later.
    assert await RawPacketRepository.get_undecrypted_count() == undecrypted_before
    assert [row async for row in RawPacketRepository.stream_all_undecrypted()] == []

    # Another message is stored as always.
    assert await _hear_channel_copy("Me: other", msg.sender_timestamp) is not None


@pytest.mark.asyncio
async def test_a_repeat_counts_for_the_same_text_sent_again(test_db):
    msg_id = await _make_message(outgoing=True)
    msg = await MessageRepository.get_by_id(msg_id)
    assert msg is not None and msg.sender_timestamp is not None
    with patch("app.routers.messages.broadcast_event"):
        await delete_message(msg_id)
    again = await MessageRepository.create(
        msg_type="CHAN",
        text=msg.text,
        conversation_key=CHAN_KEY,
        sender_timestamp=msg.sender_timestamp,
        received_at=msg.received_at,
        outgoing=True,
    )
    assert again is not None

    await _hear_channel_copy(msg.text, msg.sender_timestamp)
    stored = await MessageRepository.get_by_id(again)
    assert stored is not None and stored.acked == 1


@pytest.mark.asyncio
async def test_a_late_repeat_does_not_bring_a_deleted_dm_back(test_db):
    key = "ab" * 32
    now = int(time.time())
    msg_id = await MessageRepository.create(
        msg_type="PRIV",
        text="hi",
        conversation_key=key,
        sender_timestamp=now,
        received_at=now,
        outgoing=True,
    )
    assert msg_id is not None
    with patch("app.routers.messages.broadcast_event"):
        await delete_message(msg_id)

    async def hear(outgoing: bool) -> int | None:
        packet_id, _ = await RawPacketRepository.create(b"\x09\x00late-dm-repeat", now)
        return await create_dm_message_from_decrypted(
            packet_id=packet_id,
            decrypted=DecryptedDirectMessage(
                timestamp=now, flags=0, message="hi", dest_hash="ab", src_hash="cd"
            ),
            their_public_key=key,
            our_public_key="cd" * 32,
            outgoing=outgoing,
            broadcast_fn=lambda *args, **kwargs: None,
        )

    assert await hear(outgoing=True) is None
    assert await MessageRepository.get_all(msg_type="PRIV", conversation_key=key) == []
    # The contact saying the same thing is another message.
    assert await hear(outgoing=False) is not None
