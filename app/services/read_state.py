"""Marking a conversation unread again."""

from typing import Any, Literal

from fastapi import HTTPException

from app.models import AppSettings, Message
from app.repository import (
    AppSettingsRepository,
    ChannelRepository,
    ContactRepository,
    MessageRepository,
)
from app.services.radio_runtime import radio_runtime as radio_manager
from app.websocket import broadcast_read_state


async def get_current_unreads(settings: AppSettings) -> dict:
    """Unread counts and mention flags of all conversations, as the app shows them."""
    mc = radio_manager.meshcore
    name = (mc.self_info.get("name") or None) if mc and mc.self_info else None
    return await MessageRepository.get_unread_counts(
        name,
        blocked_keys=settings.blocked_keys or None,
        blocked_names=settings.blocked_names or None,
        watch_words=settings.watch_words,
    )


async def mark_unread_from_message(msg: Message) -> dict[str, Any]:
    """Move a conversation's read point to just before `msg` and tell every open tab."""
    # Whole-second cursor, plus the chosen id so earlier rows in that second
    # stay read. received_at is a protocol second; several messages share one.
    last_read_at = max(0, msg.received_at - 1)
    if msg.type == "CHAN":
        updated = await ChannelRepository.update_last_read_at(
            msg.conversation_key, last_read_at, unread_from_id=msg.id
        )
        state_key = f"channel-{msg.conversation_key}"
    else:
        updated = await ContactRepository.update_last_read_at(
            msg.conversation_key, last_read_at, unread_from_id=msg.id
        )
        state_key = f"contact-{msg.conversation_key}"
    if not updated:
        raise HTTPException(status_code=404, detail="Conversation not found")

    settings = await AppSettingsRepository.get()
    unread_count = await MessageRepository.count_incoming_after(
        msg.type,
        msg.conversation_key,
        last_read_at,
        from_id=msg.id,
        blocked_keys=settings.blocked_keys,
        blocked_names=settings.blocked_names,
    )
    # Other tabs with this conversation open would otherwise mark it read again.
    broadcast_read_state(state_key, last_read_at, unread_from_id=msg.id, unread_count=unread_count)
    return {
        "status": "ok",
        "state_key": state_key,
        "last_read_at": last_read_at,
        "unread_from_id": msg.id,
        "unread_count": unread_count,
    }


async def mark_conversation_unread(
    msg_type: Literal["CHAN", "PRIV"], conversation_key: str
) -> dict[str, Any]:
    """Mark a conversation unread from the newest message someone else sent in it."""
    settings = await AppSettingsRepository.get()
    message_id = await MessageRepository.get_latest_incoming_id(
        msg_type,
        conversation_key,
        blocked_keys=settings.blocked_keys,
        blocked_names=settings.blocked_names,
    )
    msg = await MessageRepository.get_by_id(message_id) if message_id is not None else None
    if msg is None:
        raise HTTPException(status_code=409, detail="There is no received message here yet")
    return await mark_unread_from_message(msg)
