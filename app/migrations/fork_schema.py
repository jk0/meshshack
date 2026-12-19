"""Schema additions made by this fork (jk0), applied on every startup.

Upstream numbers its migrations and records the last one applied in
``PRAGMA user_version``. A numbered fork migration would claim a number
upstream later uses for something else, and databases that ran ours would
then skip theirs. Fork additions live here instead: each one checks whether
it is already applied, so running them every time is safe, and they never
touch ``user_version``. The file name has no ``_NNN_`` prefix, so the
numbered runner skips it.
"""

import aiosqlite

# (table, column, column DDL)
_FORK_COLUMNS: tuple[tuple[str, str, str], ...] = (
    ("app_settings", "watch_words", "TEXT NOT NULL DEFAULT '[]'"),
    ("app_settings", "favorite_quiet_hours", "INTEGER NOT NULL DEFAULT 24"),
    ("app_settings", "backup_keep", "INTEGER NOT NULL DEFAULT 7"),
    ("app_settings", "quick_replies", "TEXT NOT NULL DEFAULT '[]'"),
    # Set when a conversation was marked unread from one message: earlier rows
    # in that same second stay read. NULL means the whole-second cursor.
    ("channels", "unread_from_id", "INTEGER"),
    ("contacts", "unread_from_id", "INTEGER"),
)


async def ensure_fork_schema(conn: aiosqlite.Connection) -> None:
    tables_cursor = await conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
    tables = {row[0] for row in await tables_cursor.fetchall()}
    for table, column, ddl in _FORK_COLUMNS:
        if table not in tables:
            continue
        col_cursor = await conn.execute(f"PRAGMA table_info({table})")
        if column not in {row[1] for row in await col_cursor.fetchall()}:
            await conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}")
    await conn.commit()
