"""Area alerts already handled, so that each is announced once."""

from dataclasses import dataclass

from app.database import db
from app.models import AreaAlertRecord


@dataclass
class AreaAlert:
    key: str
    title: str
    text: str
    urgent: bool
    issued_at: int
    expires_at: int | None = None
    found_at: int = 0


class AreaAlertRepository:
    @staticmethod
    async def get_keys() -> set[str]:
        async with db.readonly() as conn:
            async with conn.execute("SELECT key FROM area_alerts") as cursor:
                return {row[0] for row in await cursor.fetchall()}

    @staticmethod
    async def add(alert: AreaAlert, now: int, *, announced: bool, for_channel: bool) -> None:
        async with db.tx() as conn:
            await conn.execute_insert(
                "INSERT OR IGNORE INTO area_alerts "
                "(key, title, text, urgent, expires_at, found_at, announced, channel_state) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    alert.key,
                    alert.title,
                    alert.text,
                    int(alert.urgent),
                    alert.expires_at,
                    now,
                    int(announced),
                    "waiting" if for_channel else None,
                ),
            )

    @staticmethod
    async def get_waiting() -> list[AreaAlert]:
        """Alerts still to go to the channel, the urgent ones first."""
        async with db.readonly() as conn:
            async with conn.execute(
                "SELECT key, title, text, urgent, expires_at, found_at FROM area_alerts "
                "WHERE channel_state = 'waiting' ORDER BY urgent DESC, found_at, key"
            ) as cursor:
                rows = await cursor.fetchall()
        return [
            AreaAlert(
                key=row["key"],
                title=row["title"],
                text=row["text"],
                urgent=bool(row["urgent"]),
                issued_at=row["found_at"],
                expires_at=row["expires_at"],
                found_at=row["found_at"],
            )
            for row in rows
        ]

    @staticmethod
    async def set_channel_state(key: str, state: str, at: int | None = None) -> None:
        async with db.tx() as conn:
            async with conn.execute(
                "UPDATE area_alerts SET channel_state = ?, channel_sent_at = ? WHERE key = ?",
                (state, at, key),
            ):
                pass

    @staticmethod
    async def count_sent_since(start: int) -> int:
        async with db.readonly() as conn:
            async with conn.execute(
                "SELECT COUNT(*) FROM area_alerts WHERE channel_sent_at > ?", (start,)
            ) as cursor:
                row = await cursor.fetchone()
        return int(row[0]) if row else 0

    @staticmethod
    async def get_recent(limit: int) -> list[AreaAlertRecord]:
        async with db.readonly() as conn:
            async with conn.execute(
                "SELECT key, text, found_at, expires_at, announced, channel_state "
                "FROM area_alerts WHERE text != '' ORDER BY found_at DESC, key LIMIT ?",
                (limit,),
            ) as cursor:
                rows = await cursor.fetchall()
        return [
            AreaAlertRecord(**{**dict(row), "announced": bool(row["announced"])}) for row in rows
        ]

    @staticmethod
    async def prune(before: int) -> None:
        """Forget old alerts, but never one that is still in force."""
        async with db.tx() as conn:
            async with conn.execute(
                "DELETE FROM area_alerts WHERE found_at < ? AND COALESCE(expires_at, 0) < ?",
                (before, before),
            ):
                pass
