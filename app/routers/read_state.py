"""Read state management endpoints."""

import logging
import time

from fastapi import APIRouter

from app.models import UnreadCounts
from app.repository import (
    AppSettingsRepository,
    ChannelRepository,
    ContactRepository,
)
from app.services.read_state import get_current_unreads
from app.websocket import broadcast_read_state

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/read-state", tags=["read-state"])


@router.get("/unreads", response_model=UnreadCounts)
async def get_unreads() -> UnreadCounts:
    """Get unread counts, mention flags, and last message times for all conversations.

    Computes unread counts server-side using last_read_at timestamps on
    channels and contacts, avoiding the need to fetch bulk messages.
    The radio's own name is sourced directly from the connected radio
    for @mention detection.
    """
    data = await get_current_unreads(await AppSettingsRepository.get())
    return UnreadCounts(**data)


@router.post("/mark-all-read")
async def mark_all_read() -> dict:
    """Mark all contacts and channels as read.

    Updates last_read_at to current timestamp for all contacts and channels
    using two repository updates (same timestamp value across both tables).
    """
    now = int(time.time())

    await ContactRepository.mark_all_read(now)
    await ChannelRepository.mark_all_read(now)

    logger.info("Marked all contacts and channels as read at %d", now)
    broadcast_read_state(None, now)
    return {"status": "ok", "timestamp": now}
