"""Fork schema additions apply once, run safely every startup, and leave user_version alone."""

import aiosqlite
import pytest

from app.migrations.fork_schema import ensure_fork_schema


@pytest.mark.asyncio
async def test_adds_missing_columns_idempotently():
    async with aiosqlite.connect(":memory:") as conn:
        await conn.execute("CREATE TABLE app_settings (id INTEGER PRIMARY KEY)")
        await conn.execute("INSERT INTO app_settings (id) VALUES (1)")
        await conn.execute("PRAGMA user_version = 71")

        await ensure_fork_schema(conn)
        await ensure_fork_schema(conn)

        cursor = await conn.execute("SELECT watch_words FROM app_settings")
        assert (await cursor.fetchone())[0] == "[]"
        cursor = await conn.execute("PRAGMA user_version")
        assert (await cursor.fetchone())[0] == 71


@pytest.mark.asyncio
async def test_skips_missing_tables():
    async with aiosqlite.connect(":memory:") as conn:
        await ensure_fork_schema(conn)  # no app_settings yet: nothing to do
