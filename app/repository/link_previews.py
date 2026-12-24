"""Link previews already fetched, so a restart does not fetch every page again."""

import time

from app.database import db

MAX_KEPT = 1000


class LinkPreviewRepository:
    @staticmethod
    async def get(url: str) -> tuple[int, str] | None:
        """When the page was fetched, and its preview as JSON."""
        async with db.readonly() as conn:
            async with conn.execute(
                "SELECT fetched_at, preview FROM link_previews WHERE url = ?", (url,)
            ) as cursor:
                row = await cursor.fetchone()
        return (row["fetched_at"], row["preview"]) if row else None

    @staticmethod
    async def save(url: str, preview: str) -> None:
        """Store a preview; beyond MAX_KEPT the oldest go."""
        async with db.tx() as conn:
            async with conn.execute(
                "INSERT INTO link_previews (url, preview, fetched_at) VALUES (?, ?, ?) "
                "ON CONFLICT(url) DO UPDATE SET preview = excluded.preview, "
                "fetched_at = excluded.fetched_at",
                (url, preview, int(time.time())),
            ):
                pass
            async with conn.execute(
                "DELETE FROM link_previews WHERE url NOT IN "
                "(SELECT url FROM link_previews ORDER BY fetched_at DESC LIMIT ?)",
                (MAX_KEPT,),
            ):
                pass
