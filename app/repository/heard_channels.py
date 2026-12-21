"""Queries behind the list of open and hashtag channels heard."""

import re

from app.database import db

_MENTIONED = re.compile(r"(?<![\w#])#([^\W_][\w-]{1,30})")
MAX_TRIED_NAMES = 500


class HeardChannelRepository:
    @staticmethod
    async def get_unread_packet_ids(since: int) -> set[int]:
        async with db.readonly() as conn:
            async with conn.execute(
                "SELECT id FROM raw_packets WHERE message_id IS NULL AND timestamp > ?", (since,)
            ) as cursor:
                return {row[0] for row in await cursor.fetchall()}

    @staticmethod
    async def get_unread_packets(
        since: int, after_id: int, limit: int
    ) -> list[tuple[int, int, bytes]]:
        """Packets no key has opened, oldest first: id, time and data."""
        async with db.readonly() as conn:
            async with conn.execute(
                "SELECT id, timestamp, data FROM raw_packets "
                "WHERE message_id IS NULL AND timestamp > ? AND id > ? ORDER BY id LIMIT ?",
                (since, after_id, limit),
            ) as cursor:
                return [(row[0], row[1], bytes(row[2])) for row in await cursor.fetchall()]

    @staticmethod
    async def count_messages(since: int) -> dict[str, tuple[int, int]]:
        """Messages heard and the time of the last one, by channel key."""
        async with db.readonly() as conn:
            async with conn.execute(
                "SELECT conversation_key, COUNT(*), MAX(received_at) FROM messages "
                "WHERE type = 'CHAN' AND outgoing = 0 AND received_at > ? "
                "GROUP BY conversation_key",
                (since,),
            ) as cursor:
                return {row[0].upper(): (row[1], row[2]) for row in await cursor.fetchall()}

    @staticmethod
    async def get_mentioned_names(since: int) -> set[str]:
        """Names written as #name in messages: people often say which channel to join."""
        async with db.readonly() as conn:
            async with conn.execute(
                "SELECT text FROM messages WHERE received_at > ? AND text LIKE '%#%'", (since,)
            ) as cursor:
                texts = [row[0] or "" for row in await cursor.fetchall()]
        names = {name for text in texts for name in _MENTIONED.findall(text)}
        return names | {name.lower() for name in names}

    @staticmethod
    async def get_tried_names() -> list[str]:
        """Names the user asked to try, without the #."""
        async with db.readonly() as conn:
            async with conn.execute("SELECT name FROM channel_names_tried") as cursor:
                return [row[0] for row in await cursor.fetchall()]

    @staticmethod
    async def add_tried_name(name: str, now: int) -> None:
        async with db.tx() as conn:
            await conn.execute_insert(
                "INSERT OR REPLACE INTO channel_names_tried (name, tried_at) VALUES (?, ?)",
                (name, now),
            )
            async with conn.execute(
                "DELETE FROM channel_names_tried WHERE name NOT IN "
                "(SELECT name FROM channel_names_tried ORDER BY tried_at DESC LIMIT ?)",
                (MAX_TRIED_NAMES,),
            ):
                pass
