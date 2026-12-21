"""Messages queued to send later, once or on a daily or weekly repeat."""

import time
from typing import Literal

from pydantic import BaseModel

from app.database import db

Repeat = Literal["once", "daily", "weekly"]
ConversationType = Literal["channel", "contact"]

_COLUMNS = (
    "id, conversation_type, conversation_key, text, next_at, repeat, created_at, "
    "last_sent_at, last_error, when_heard, timezone"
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
    # Waits until the contact is heard; next_at is then when to give up.
    when_heard: bool = False
    # IANA zone a repeat keeps its time of day in. None: made before zones were
    # kept, so it steps in fixed 24 hours.
    timezone: str | None = None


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
        when_heard=bool(row[9]),
        timezone=row[10],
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
        when_heard: bool = False,
        timezone: str | None = None,
    ) -> ScheduledMessage:
        async with db.tx() as conn:
            async with conn.execute(
                "INSERT INTO scheduled_messages (conversation_type, conversation_key, text, "
                "next_at, repeat, created_at, when_heard, timezone) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING " + _COLUMNS,
                (
                    conversation_type,
                    conversation_key,
                    text,
                    next_at,
                    repeat,
                    int(time.time()),
                    int(when_heard),
                    timezone,
                ),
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
                f"SELECT {_COLUMNS} FROM scheduled_messages "
                "WHERE next_at <= ? AND when_heard = 0 ORDER BY next_at, id",
                (now,),
            ) as cursor:
                return [_row(row) for row in await cursor.fetchall()]

    @staticmethod
    async def get_waiting() -> list[tuple[ScheduledMessage, int]]:
        """Messages waiting for their contact, and when it was last heard (0: never)."""
        async with db.readonly() as conn:
            async with conn.execute(
                f"SELECT {_COLUMNS}, (SELECT COALESCE(MAX(last_seen), 0) FROM contacts "
                "WHERE public_key = conversation_key) FROM scheduled_messages "
                "WHERE when_heard = 1 ORDER BY id"
            ) as cursor:
                return [(_row(row), int(row[11])) for row in await cursor.fetchall()]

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

    @staticmethod
    async def note_error(schedule_id: int, error: str) -> None:
        """Remember why a waiting message could not be sent, without moving its deadline."""
        async with db.tx() as conn:
            async with conn.execute(
                "UPDATE scheduled_messages SET last_error = ? WHERE id = ?",
                (error, schedule_id),
            ):
                pass
