"""Web app display preferences, shared by every browser that opens RemoteTerm."""

import time

from app.database import db


class UiPreferenceRepository:
    @staticmethod
    async def get_all() -> dict[str, str | None]:
        """Every preference; None marks one that was cleared."""
        async with db.readonly() as conn:
            async with conn.execute("SELECT key, value FROM ui_preferences") as cursor:
                return {row[0]: row[1] for row in await cursor.fetchall()}

    @staticmethod
    async def set_many(values: dict[str, str | None]) -> None:
        """Store the given preferences; None clears one."""
        now = int(time.time())
        async with db.tx() as conn:
            await conn.executemany(
                "INSERT INTO ui_preferences (key, value, updated_at) VALUES (?, ?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value, "
                "updated_at = excluded.updated_at",
                [(key, value, now) for key, value in values.items()],
            )
