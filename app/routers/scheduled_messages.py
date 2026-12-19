"""Scheduled messages: list, create, cancel."""

import time
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.repository import ChannelRepository, ContactRepository, ScheduledMessageRepository
from app.repository.scheduled_messages import ScheduledMessage
from app.routers.messages import _require_text_fits, current_radio_name
from app.services.message_send import max_text_bytes

router = APIRouter(prefix="/scheduled-messages", tags=["scheduled-messages"])

MAX_SCHEDULED = 50
MAX_AHEAD_SECONDS = 366 * 86400


class ScheduledMessageCreate(BaseModel):
    conversation_type: Literal["channel", "contact"]
    conversation_key: str = Field(min_length=32, max_length=64)
    text: str = Field(min_length=1)
    send_at: int = Field(description="When to send (Unix seconds); repeats keep this time")
    repeat: Literal["once", "daily", "weekly"] = "once"


@router.get("", response_model=list[ScheduledMessage])
async def list_scheduled_messages() -> list[ScheduledMessage]:
    """All scheduled messages, soonest first."""
    return await ScheduledMessageRepository.list_all()


@router.post("", response_model=ScheduledMessage)
async def create_scheduled_message(request: ScheduledMessageCreate) -> ScheduledMessage:
    now = int(time.time())
    if request.send_at < now - 60:
        raise HTTPException(status_code=422, detail="Pick a time in the future")
    if request.send_at > now + MAX_AHEAD_SECONDS:
        raise HTTPException(status_code=422, detail="Pick a time within a year")
    if len(await ScheduledMessageRepository.list_all()) >= MAX_SCHEDULED:
        raise HTTPException(status_code=422, detail=f"At most {MAX_SCHEDULED} scheduled messages")

    text = request.text.strip()
    if not text:
        raise HTTPException(status_code=422, detail="Message is empty")
    if request.conversation_type == "channel":
        key = request.conversation_key.upper()
        if await ChannelRepository.get_by_key(key) is None:
            raise HTTPException(status_code=404, detail="Channel not found")
        _require_text_fits(text, max_text_bytes(current_radio_name()))
    else:
        key = request.conversation_key.lower()
        if await ContactRepository.get_by_key(key) is None:
            raise HTTPException(status_code=404, detail="Contact not found")
        _require_text_fits(text, max_text_bytes())

    return await ScheduledMessageRepository.create(
        conversation_type=request.conversation_type,
        conversation_key=key,
        text=text,
        next_at=max(request.send_at, now),
        repeat=request.repeat,
    )


@router.delete("/{schedule_id}")
async def delete_scheduled_message(schedule_id: int) -> dict:
    if not await ScheduledMessageRepository.delete(schedule_id):
        raise HTTPException(status_code=404, detail="Scheduled message not found")
    return {"status": "ok"}
