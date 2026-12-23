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


@pytest.mark.asyncio
async def test_renames_preferences_saved_under_the_old_app_name():
    async with aiosqlite.connect(":memory:") as conn:
        await ensure_fork_schema(conn)
        await conn.executemany(
            "INSERT INTO ui_preferences VALUES (?, ?, 1)",
            [
                ("remoteterm-theme", "light"),  # no longer a setting: dropped
                ("remoteterm-sortOrder", "alpha"),
                ("remoteterm-font-scale", "110"),
                ("meshshack-font-scale", "120"),  # newer: wins
                ("meshcore_security_warning_acknowledged", "true"),
            ],
        )

        await ensure_fork_schema(conn)

        cursor = await conn.execute("SELECT key, value FROM ui_preferences")
        assert dict(await cursor.fetchall()) == {
            "meshshack-sortOrder": "alpha",
            "meshshack-font-scale": "120",
            "meshcore_security_warning_acknowledged": "true",
        }
