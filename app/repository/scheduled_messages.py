"""Messages queued to send later, once or on a daily or weekly repeat."""

import time
from typing import Literal

from pydantic import BaseModel

from app.database import db

Repeat = Literal["once", "daily", "weekly"]
ConversationType = Literal["channel", "contact"]

_COLUMNS = (
    "id, conversation_type, conversation_key, text, next_at, repeat, created_at, "
    "last_sent_at, last_error"
)


class ScheduledMessage(BaseModel):
    id: int
    conversation_type: ConversationType
    conversation_key: str
    text: str
    next_at: int
    repeat: Repeat
    created_at: int
    last_sent_at: int | None = None
    last_error: str | None = None


def _row(row) -> ScheduledMessage:
    return ScheduledMessage(
        id=row[0],
        conversation_type=row[1],
        conversation_key=row[2],
        text=row[3],
        next_at=row[4],
        repeat=row[5],
        created_at=row[6],
        last_sent_at=row[7],
        last_error=row[8],
    )


class ScheduledMessageRepository:
    @staticmethod
    async def create(
        *,
        conversation_type: ConversationType,
        conversation_key: str,
        text: str,
        next_at: int,
        repeat: Repeat,
    ) -> ScheduledMessage:
        async with db.tx() as conn:
            async with conn.execute(
                "INSERT INTO scheduled_messages (conversation_type, conversation_key, text, "
                "next_at, repeat, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING " + _COLUMNS,
                (conversation_type, conversation_key, text, next_at, repeat, int(time.time())),
            ) as cursor:
                row = await cursor.fetchone()
        assert row is not None
        return _row(row)

    @staticmethod
    async def list_all() -> list[ScheduledMessage]:
        async with db.readonly() as conn:
            async with conn.execute(
                f"SELECT {_COLUMNS} FROM scheduled_messages ORDER BY next_at, id"
            ) as cursor:
                return [_row(row) for row in await cursor.fetchall()]

    @staticmethod
    async def get_due(now: int) -> list[ScheduledMessage]:
        async with db.readonly() as conn:
            async with conn.execute(
                f"SELECT {_COLUMNS} FROM scheduled_messages WHERE next_at <= ? ORDER BY next_at, id",
                (now,),
            ) as cursor:
                return [_row(row) for row in await cursor.fetchall()]

    @staticmethod
    async def delete(schedule_id: int) -> bool:
        async with db.tx() as conn:
            async with conn.execute(
                "DELETE FROM scheduled_messages WHERE id = ?", (schedule_id,)
            ) as cursor:
                return cursor.rowcount > 0

    @staticmethod
    async def record_run(
        schedule_id: int, *, next_at: int, sent_at: int | None, error: str | None
    ) -> None:
        """Move a repeating schedule to its next time, noting how this run went."""
        async with db.tx() as conn:
            async with conn.execute(
                "UPDATE scheduled_messages SET next_at = ?, last_error = ?, "
                "last_sent_at = COALESCE(?, last_sent_at) WHERE id = ?",
                (next_at, error, sent_at, schedule_id),
            ):
                pass
