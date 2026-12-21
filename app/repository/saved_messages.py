"""Messages the user saved to find again."""

import time

from app.database import db
from app.models import Message
from app.repository.messages import MessageRepository


class SavedMessageRepository:
    @staticmethod
    async def set_saved(message_id: int, saved: bool) -> None:
        async with db.tx() as conn:
            if saved:
                await conn.execute_insert(
                    "INSERT OR IGNORE INTO saved_messages (message_id, saved_at) VALUES (?, ?)",
                    (message_id, int(time.time())),
                )
            else:
                async with conn.execute(
                    "DELETE FROM saved_messages WHERE message_id = ?", (message_id,)
                ):
                    pass

    @staticmethod
    async def get_ids() -> list[int]:
        async with db.readonly() as conn:
            async with conn.execute(
                "SELECT message_id FROM saved_messages JOIN messages ON messages.id = message_id"
            ) as cursor:
                return [row[0] for row in await cursor.fetchall()]

    @staticmethod
    async def get_messages(limit: int, offset: int) -> list[Message]:
        """Saved messages, the one saved last first."""
        async with db.readonly() as conn:
            async with conn.execute(
                f"SELECT {MessageRepository._message_select('messages')} "
                "FROM saved_messages JOIN messages ON messages.id = saved_messages.message_id "
                "ORDER BY saved_messages.saved_at DESC, messages.id DESC LIMIT ? OFFSET ?",
                (limit, offset),
            ) as cursor:
                rows = await cursor.fetchall()
        return [MessageRepository._row_to_message(row) for row in rows]
