"""Schema additions made by this project, applied on every startup.

"Upstream" is statico/remoteterm-meshcore, which this project is based on.

Upstream numbers its migrations and records the last one applied in
``PRAGMA user_version``. A numbered migration of ours would claim a number
upstream later uses for something else, and databases that ran ours would
then skip theirs. Ours live here instead: each one checks whether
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
    ("app_settings", "push_mentions", "INTEGER NOT NULL DEFAULT 0"),
    # JSON of app.models.AlertKinds; '{}' means all on.
    ("app_settings", "alert_kinds", "TEXT NOT NULL DEFAULT '{}'"),
    # JSON of app.models.QuietHours; '{}' means its defaults (off).
    ("app_settings", "quiet_hours", "TEXT NOT NULL DEFAULT '{}'"),
    # JSON of app.models.DigestSettings; '{}' means its defaults (off).
    ("app_settings", "digest", "TEXT NOT NULL DEFAULT '{}'"),
    ("app_settings", "digest_last_sent", "INTEGER NOT NULL DEFAULT 0"),
    # JSON of app.models.AreaAlertSettings; '{}' means its defaults (off).
    ("app_settings", "area_alerts", "TEXT NOT NULL DEFAULT '{}'"),
    # 1: waits for the contact to be heard; next_at is then when to give up.
    ("scheduled_messages", "when_heard", "INTEGER NOT NULL DEFAULT 0"),
    # IANA zone a repeat keeps its time of day in; NULL steps in fixed 24 hours.
    ("scheduled_messages", "timezone", "TEXT"),
    # JSON of app.models.FileHost; '{}' means its defaults (qu.ax).
    ("app_settings", "file_host", "TEXT NOT NULL DEFAULT '{}'"),
    # Set when a conversation was marked unread from one message: earlier rows
    # in that same second stay read. NULL means the whole-second cursor.
    ("channels", "unread_from_id", "INTEGER"),
    ("contacts", "unread_from_id", "INTEGER"),
)


# Tables, created when missing.
_FORK_TABLES: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS scheduled_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_type TEXT NOT NULL CHECK (conversation_type IN ('channel', 'contact')),
        conversation_key TEXT NOT NULL,
        text TEXT NOT NULL,
        next_at INTEGER NOT NULL,
        repeat TEXT NOT NULL DEFAULT 'once' CHECK (repeat IN ('once', 'daily', 'weekly')),
        created_at INTEGER NOT NULL,
        last_sent_at INTEGER,
        last_error TEXT
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_scheduled_messages_next_at ON scheduled_messages (next_at)",
    """
    CREATE TABLE IF NOT EXISTS saved_messages (
        message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        saved_at INTEGER NOT NULL
    )
    """,
    # channel_state: NULL (not for a channel), waiting, sent, missed, limited
    # or unconfirmed (the radio did not say whether it went out).
    """
    CREATE TABLE IF NOT EXISTS area_alerts (
        key TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        text TEXT NOT NULL,
        urgent INTEGER NOT NULL,
        expires_at INTEGER,
        found_at INTEGER NOT NULL,
        announced INTEGER NOT NULL,
        channel_state TEXT,
        channel_sent_at INTEGER
    )
    """,
    # Hashtag names the user asked to try on channels heard, without the #.
    """
    CREATE TABLE IF NOT EXISTS channel_names_tried (
        name TEXT PRIMARY KEY,
        tried_at INTEGER NOT NULL
    )
    """,
    # Display preferences the web app used to keep in each browser. A NULL
    # value records a cleared preference, so a browser that still has the old
    # value does not upload it again.
    """
    CREATE TABLE IF NOT EXISTS ui_preferences (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at INTEGER NOT NULL
    )
    """,
    # Title and description of pages linked in messages, as JSON.
    """
    CREATE TABLE IF NOT EXISTS link_previews (
        url TEXT PRIMARY KEY,
        preview TEXT NOT NULL,
        fetched_at INTEGER NOT NULL
    )
    """,
    # Quiet-hours morning summary, one row per notifier, so a restart can still send it.
    """
    CREATE TABLE IF NOT EXISTS quiet_digest (
        bucket TEXT PRIMARY KEY,
        payload TEXT NOT NULL
    )
    """,
)


async def ensure_fork_schema(conn: aiosqlite.Connection) -> None:
    for ddl in _FORK_TABLES:
        await conn.execute(ddl)
    tables_cursor = await conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
    tables = {row[0] for row in await tables_cursor.fetchall()}
    for table, column, ddl in _FORK_COLUMNS:
        if table not in tables:
            continue
        col_cursor = await conn.execute(f"PRAGMA table_info({table})")
        if column not in {row[1] for row in await col_cursor.fetchall()}:
            await conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}")
    # Before 4.0.0 the app was called RemoteTerm, and so were these keys.
    await conn.execute(
        "UPDATE OR IGNORE ui_preferences SET key = 'meshshack-' || substr(key, 12) "
        "WHERE key LIKE 'remoteterm-%'"
    )
    await conn.execute("DELETE FROM ui_preferences WHERE key LIKE 'remoteterm-%'")
    # The app has one look now, so there is no theme to remember.
    await conn.execute("DELETE FROM ui_preferences WHERE key = 'meshshack-theme'")
    await conn.commit()
