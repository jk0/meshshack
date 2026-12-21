"""The quiet-hours summary, kept so a restart can still send it."""

import json

from app.database import db


class QuietDigestRepository:
    @staticmethod
    async def load(bucket: str) -> dict | None:
        async with db.readonly() as conn:
            async with conn.execute(
                "SELECT payload FROM quiet_digest WHERE bucket = ?", (bucket,)
            ) as cursor:
                row = await cursor.fetchone()
        if row is None:
            return None
        try:
            payload = json.loads(row["payload"])
        except (TypeError, json.JSONDecodeError):
            return None
        return payload if isinstance(payload, dict) else None

    @staticmethod
    async def save(bucket: str, payload: dict) -> None:
        encoded = json.dumps(payload, separators=(",", ":"))
        async with db.tx() as conn:
            async with conn.execute(
                "INSERT INTO quiet_digest (bucket, payload) VALUES (?, ?) "
                "ON CONFLICT(bucket) DO UPDATE SET payload = excluded.payload",
                (bucket, encoded),
            ):
                pass

    @staticmethod
    async def delete(bucket: str) -> None:
        async with db.tx() as conn:
            async with conn.execute("DELETE FROM quiet_digest WHERE bucket = ?", (bucket,)):
                pass
