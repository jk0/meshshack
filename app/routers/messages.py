import logging
import re
import time
from datetime import UTC, datetime, tzinfo
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse

from app.event_handlers import track_pending_ack
from app.keystore import get_public_key
from app.models import (
    Message,
    MessageReaction,
    MessagesAroundResponse,
    ResendChannelMessageResponse,
    SendChannelMessageRequest,
    SendDirectMessageRequest,
)
from app.repository import (
    AmbiguousPublicKeyPrefixError,
    AppSettingsRepository,
    ChannelRepository,
    ContactRepository,
    MessageRepository,
    SavedMessageRepository,
)
from app.services.message_send import (
    DM_SEND_MAX_ATTEMPTS,
    SCOPE_UNSET,
    dm_retries_in_flight,
    max_text_bytes,
    paced_send,
    resend_channel_message_record,
    send_channel_message_to_channel,
    send_direct_message_to_contact,
)
from app.services.radio_runtime import radio_runtime as radio_manager
from app.websocket import broadcast_error, broadcast_event, broadcast_read_state

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/messages", tags=["messages"])


@router.get("/around/{message_id}", response_model=MessagesAroundResponse)
async def get_messages_around(
    message_id: int,
    type: str | None = Query(default=None, description="Filter by type: PRIV or CHAN"),
    conversation_key: str | None = Query(default=None, description="Filter by conversation key"),
    context: int = Query(default=100, ge=1, le=500, description="Number of messages before/after"),
) -> MessagesAroundResponse:
    """Get messages around a specific message for jump-to-message navigation."""
    settings = await AppSettingsRepository.get()
    blocked_keys = settings.blocked_keys or None
    blocked_names = settings.blocked_names or None
    messages, has_older, has_newer = await MessageRepository.get_around(
        message_id=message_id,
        msg_type=type,
        conversation_key=conversation_key,
        context_size=context,
        blocked_keys=blocked_keys,
        blocked_names=blocked_names,
    )
    return MessagesAroundResponse(messages=messages, has_older=has_older, has_newer=has_newer)


@router.get("/dm-retries")
async def get_dm_retries() -> dict:
    """DMs whose delivery retries are still running: message id -> attempt.

    A page that reloads mid-retry has missed the retry notices; this lets it
    show such a DM as still in progress rather than offer to send it again.
    """
    return {
        "max_attempts": DM_SEND_MAX_ATTEMPTS,
        "retries": {str(mid): attempt for mid, attempt in dm_retries_in_flight().items()},
    }


@router.get("/export")
async def export_messages(
    type: Literal["PRIV", "CHAN"] = Query(description="PRIV or CHAN"),
    conversation_key: str = Query(description="Channel key or contact public key"),
    format: Literal["markdown", "csv"] = Query(default="markdown"),
    tz: str | None = Query(
        default=None, description="IANA time zone for times, e.g. America/Chicago"
    ),
) -> StreamingResponse:
    """Download one conversation's whole history, oldest first, as Markdown or CSV."""
    from app.services.conversation_export import export_conversation

    zone: tzinfo = UTC
    if tz:
        try:
            zone = ZoneInfo(tz)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise HTTPException(status_code=422, detail=f"Unknown time zone: {tz[:64]}") from exc

    contact_name: str | None = None
    if type == "CHAN":
        channel = await ChannelRepository.get_by_key(conversation_key)
        if not channel:
            raise HTTPException(status_code=404, detail="Channel not found")
        key, title = channel.key, channel.name
    else:
        contact = await ContactRepository.get_by_key(conversation_key.lower())
        if not contact:
            raise HTTPException(status_code=404, detail="Contact not found")
        key, contact_name = contact.public_key, contact.name
        title = contact.name or contact.public_key[:12]

    settings = await AppSettingsRepository.get()
    body = export_conversation(
        fmt=format,
        msg_type=type,
        conversation_key=key,
        title=title,
        contact_name=contact_name,
        self_name=current_radio_name(),
        tz=zone,
        blocked_keys=settings.blocked_keys or None,
        blocked_names=settings.blocked_names or None,
    )
    slug = re.sub(r"[^A-Za-z0-9._-]+", "-", title).strip("-")[:48] or "conversation"
    extension, media_type = ("csv", "text/csv") if format == "csv" else ("md", "text/markdown")
    filename = f"remoteterm-{slug}-{datetime.now(zone):%Y-%m-%d}.{extension}"
    return StreamingResponse(
        body,
        media_type=f"{media_type}; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("", response_model=list[Message])
async def list_messages(
    limit: int = Query(default=100, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
    type: str | None = Query(default=None, description="Filter by type: PRIV or CHAN"),
    conversation_key: str | None = Query(
        default=None, description="Filter by conversation key (channel key or contact pubkey)"
    ),
    before: int | None = Query(
        default=None, description="Cursor: received_at of last seen message"
    ),
    before_id: int | None = Query(default=None, description="Cursor: id of last seen message"),
    after: int | None = Query(
        default=None, description="Forward cursor: received_at of last seen message"
    ),
    after_id: int | None = Query(
        default=None,
        description="Forward cursor: id of last seen message (alone: return ids greater than it)",
    ),
    q: str | None = Query(default=None, description="Full-text search query"),
    mentions: bool = Query(
        default=False,
        description="Only incoming messages that @[mention] this radio's name or contain a watch word",
    ),
) -> list[Message]:
    """List messages from the database."""
    settings = await AppSettingsRepository.get()
    mention_name: str | None = None
    watch_words: list[str] | None = None
    if mentions:
        mention_name = current_radio_name()
        watch_words = settings.watch_words
        if not mention_name and not watch_words:
            return []
    blocked_keys = settings.blocked_keys or None
    blocked_names = settings.blocked_names or None
    return await MessageRepository.get_all(
        limit=limit,
        offset=offset,
        msg_type=type,
        conversation_key=conversation_key,
        before=before,
        before_id=before_id,
        after=after,
        after_id=after_id,
        q=q,
        blocked_keys=blocked_keys,
        blocked_names=blocked_names,
        mention_name=mention_name,
        watch_words=watch_words,
    )


def current_radio_name() -> str:
    mc = radio_manager.meshcore
    return (mc.self_info.get("name") or "") if mc and mc.self_info else ""


def _require_text_fits(text: str, limit: int) -> None:
    """Reject text the firmware would refuse or silently truncate."""
    size = len(text.encode())
    if size > limit:
        raise HTTPException(
            status_code=422,
            detail=f"Message is {size} bytes; the limit is {limit} bytes",
        )


@router.get("/saved", response_model=list[Message])
async def list_saved_messages(
    limit: int = Query(default=50, ge=1, le=200), offset: int = Query(default=0, ge=0)
) -> list[Message]:
    """Messages the user saved, the one saved last first."""
    return await SavedMessageRepository.get_messages(limit, offset)


@router.get("/saved/ids", response_model=list[int])
async def list_saved_message_ids() -> list[int]:
    return await SavedMessageRepository.get_ids()


async def _set_saved(message_id: int, saved: bool) -> dict[str, bool]:
    if await MessageRepository.get_by_id(message_id) is None:
        raise HTTPException(status_code=404, detail="Message not found")
    await SavedMessageRepository.set_saved(message_id, saved)
    broadcast_event("message_saved", {"message_id": message_id, "saved": saved}, realtime=False)
    return {"saved": saved}


@router.put("/{message_id}/saved")
async def save_message(message_id: int) -> dict[str, bool]:
    return await _set_saved(message_id, True)


@router.delete("/{message_id}/saved")
async def unsave_message(message_id: int) -> dict[str, bool]:
    return await _set_saved(message_id, False)


@router.get("/{message_id}/reactions", response_model=list[MessageReaction])
async def get_message_reactions(
    message_id: int,
    target: str = Query(pattern="^[0-9a-f]{4}$", description="The message's reaction hash"),
) -> list[MessageReaction]:
    """Reactions to a message, oldest first, for counting poll votes."""
    message = await MessageRepository.get_by_id(message_id)
    if message is None:
        raise HTTPException(status_code=404, detail="Message not found")
    own_key = get_public_key()
    return await MessageRepository.get_reactions(
        message, target, own_key.hex() if own_key else None
    )


@router.post("/direct", response_model=Message)
async def send_direct_message(request: SendDirectMessageRequest) -> Message:
    """Send a direct message to a contact."""
    radio_manager.require_connected()
    _require_text_fits(request.text, max_text_bytes())

    # First check our database for the contact
    try:
        db_contact = await ContactRepository.get_by_key_or_prefix(request.destination)
    except AmbiguousPublicKeyPrefixError as err:
        sample = ", ".join(key[:12] for key in err.matches[:2])
        raise HTTPException(
            status_code=409,
            detail=(
                f"Ambiguous destination key prefix '{err.prefix}'. "
                f"Use a full 64-character public key. Matching contacts: {sample}"
            ),
        ) from err
    if not db_contact:
        raise HTTPException(
            status_code=404, detail=f"Contact not found in database: {request.destination}"
        )
    if len(db_contact.public_key) < 64:
        raise HTTPException(
            status_code=409,
            detail="Cannot send to an unresolved prefix-only contact until a full key is known",
        )

    async with paced_send() as sent_ids:
        message = await send_direct_message_to_contact(
            contact=db_contact,
            text=request.text,
            radio_manager=radio_manager,
            broadcast_fn=broadcast_event,
            track_pending_ack_fn=track_pending_ack,
            now_fn=time.time,
            error_broadcast_fn=broadcast_error,
        )
        sent_ids.append(message.id)
    return message


# Preferred first radio slot used for sending channel messages.
# The send service may reuse/load other app-managed slots depending on transport
# and session cache state.
TEMP_RADIO_SLOT = 0


@router.post("/channel", response_model=Message)
async def send_channel_message(request: SendChannelMessageRequest) -> Message:
    """Send a message to a channel."""
    radio_manager.require_connected()
    _require_text_fits(request.text, max_text_bytes(current_radio_name()))

    # Get channel info from our database
    db_channel = await ChannelRepository.get_by_key(request.channel_key)
    if not db_channel:
        raise HTTPException(
            status_code=404, detail=f"Channel {request.channel_key} not found in database"
        )

    # Convert channel key hex to bytes
    try:
        key_bytes = bytes.fromhex(request.channel_key)
    except ValueError:
        raise HTTPException(
            status_code=400, detail=f"Invalid channel key format: {request.channel_key}"
        ) from None

    # None field = no per-send override (fall back to the channel's persisted
    # override). An explicit string (including "" for unscoped) overrides it.
    flood_scope_override = (
        SCOPE_UNSET if request.flood_scope_override is None else request.flood_scope_override
    )

    async with paced_send() as sent_ids:
        message = await send_channel_message_to_channel(
            channel=db_channel,
            channel_key_upper=request.channel_key.upper(),
            key_bytes=key_bytes,
            text=request.text,
            radio_manager=radio_manager,
            broadcast_fn=broadcast_event,
            error_broadcast_fn=broadcast_error,
            now_fn=time.time,
            temp_radio_slot=TEMP_RADIO_SLOT,
            flood_scope_override=flood_scope_override,
        )
        sent_ids.append(message.id)
    return message


@router.delete("/{message_id}")
async def delete_message(message_id: int) -> dict:
    """Delete one of your own sent messages from RemoteTerm.

    This only removes it here: a message already transmitted cannot be recalled
    from the mesh. Any background DM retries for it stop. Messages received from
    others cannot be deleted (409); use blocking to hide a sender instead.
    """
    msg = await MessageRepository.get_by_id(message_id)
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    if not msg.outgoing:
        raise HTTPException(status_code=409, detail="Only your own sent messages can be deleted")

    if not await MessageRepository.delete_with_raw_packets(message_id):
        raise HTTPException(status_code=404, detail="Message not found")

    logger.info("Deleted outgoing %s message %d", msg.type, message_id)
    broadcast_event(
        "message_deleted",
        {"message_id": message_id, "type": msg.type, "conversation_key": msg.conversation_key},
        realtime=False,
    )
    return {"status": "ok", "message_id": message_id}


@router.post("/{message_id}/mark-unread")
async def mark_unread_from(message_id: int) -> dict:
    """Mark a conversation unread from this message onwards.

    Moves the conversation's read point to just before the message, so it and
    every later incoming message count as unread again, and tells other open
    tabs so they keep it unread too.
    """
    msg = await MessageRepository.get_by_id(message_id)
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")

    # Whole-second cursor, plus the chosen id so earlier rows in that second
    # stay read. received_at is a protocol second; several messages share one.
    last_read_at = max(0, msg.received_at - 1)
    if msg.type == "CHAN":
        updated = await ChannelRepository.update_last_read_at(
            msg.conversation_key, last_read_at, unread_from_id=message_id
        )
        state_key = f"channel-{msg.conversation_key}"
    else:
        updated = await ContactRepository.update_last_read_at(
            msg.conversation_key, last_read_at, unread_from_id=message_id
        )
        state_key = f"contact-{msg.conversation_key}"
    if not updated:
        raise HTTPException(status_code=404, detail="Conversation not found")

    unread_count = await MessageRepository.count_incoming_after(
        msg.type, msg.conversation_key, last_read_at, from_id=message_id
    )
    # Other tabs with this conversation open would otherwise mark it read again.
    broadcast_read_state(
        state_key, last_read_at, unread_from_id=message_id, unread_count=unread_count
    )
    return {
        "status": "ok",
        "state_key": state_key,
        "last_read_at": last_read_at,
        "unread_count": unread_count,
    }


RESEND_WINDOW_SECONDS = 30


@router.post(
    "/channel/{message_id}/resend",
    response_model=ResendChannelMessageResponse,
    response_model_exclude_none=True,
)
async def resend_channel_message(
    message_id: int,
    new_timestamp: bool = Query(default=False),
) -> ResendChannelMessageResponse:
    """Resend a channel message.

    When new_timestamp=False (default): byte-perfect resend using the original timestamp.
    Only allowed within 30 seconds of the original send.

    When new_timestamp=True: resend with a fresh timestamp so repeaters treat it as a
    new packet. Creates a new message row in the database. No time window restriction.
    """
    radio_manager.require_connected()

    msg = await MessageRepository.get_by_id(message_id)
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")

    if not msg.outgoing:
        raise HTTPException(status_code=400, detail="Can only resend outgoing messages")

    if msg.type != "CHAN":
        raise HTTPException(status_code=400, detail="Can only resend channel messages")

    if msg.sender_timestamp is None:
        raise HTTPException(status_code=400, detail="Message has no timestamp")

    # Byte-perfect resend enforces the 30s window; new-timestamp resend does not
    if not new_timestamp:
        elapsed = int(time.time()) - msg.sender_timestamp
        if elapsed > RESEND_WINDOW_SECONDS:
            raise HTTPException(status_code=400, detail="Resend window has expired (30 seconds)")

    db_channel = await ChannelRepository.get_by_key(msg.conversation_key)
    if not db_channel:
        raise HTTPException(status_code=404, detail=f"Channel {msg.conversation_key} not found")

    # Paced by time only: a byte-perfect resend shares the original's echo count.
    async with paced_send():
        return await resend_channel_message_record(
            message=msg,
            channel=db_channel,
            new_timestamp=new_timestamp,
            radio_manager=radio_manager,
            broadcast_fn=broadcast_event,
            error_broadcast_fn=broadcast_error,
            now_fn=time.time,
            temp_radio_slot=TEMP_RADIO_SLOT,
        )
