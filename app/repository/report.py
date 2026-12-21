"""Queries behind the mesh report (``app/services/digest.py``).

Periods run from just after ``start`` up to and including ``end``.
"""

from app.database import db
from app.models import (
    CONTACT_TYPE_REPEATER,
    CONTACT_TYPE_ROOM,
    ReportChannel,
    ReportNode,
    ReportRouteChange,
)
from app.repository.messages import mention_match_sql, message_body_sql


async def _rows(sql: str, params: tuple | list) -> list:
    async with db.readonly() as conn:
        async with conn.execute(sql, params) as cursor:
            return list(await cursor.fetchall())


async def _count(sql: str, params: tuple | list) -> int:
    return int((await _rows(sql, params))[0][0] or 0)


def _nodes(rows: list) -> list[ReportNode]:
    return [ReportNode(public_key=r[0], name=r[1], type=r[2] or 0, last_seen=r[3]) for r in rows]


class ReportRepository:
    @staticmethod
    async def count_channel_messages(start: int, end: int) -> int:
        return await _count(
            "SELECT COUNT(*) FROM messages WHERE type = 'CHAN' AND outgoing = 0 "
            "AND received_at > ? AND received_at <= ?",
            (start, end),
        )

    @staticmethod
    async def count_direct_messages(start: int, end: int) -> int:
        """From people: not repeater replies or room posts."""
        return await _count(
            "SELECT COUNT(*) FROM messages m "
            "LEFT JOIN contacts c ON c.public_key = m.conversation_key "
            "WHERE m.type = 'PRIV' AND m.outgoing = 0 AND m.received_at > ? "
            "AND m.received_at <= ? AND COALESCE(c.type, 1) NOT IN (?, ?)",
            (start, end, CONTACT_TYPE_REPEATER, CONTACT_TYPE_ROOM),
        )

    @staticmethod
    async def count_mentions(start: int, end: int, terms: list[str]) -> int:
        match, params = mention_match_sql(message_body_sql("messages"), terms)
        return await _count(
            "SELECT COUNT(*) FROM messages WHERE outgoing = 0 "
            f"AND received_at > ? AND received_at <= ? AND {match}",
            [start, end, *params],
        )

    @staticmethod
    async def get_top_channels(start: int, end: int, *, limit: int) -> list[ReportChannel]:
        """Busiest channels, muted ones left out."""
        rows = await _rows(
            "SELECT c.key, c.name, COUNT(*) AS n FROM messages m "
            "JOIN channels c ON c.key = m.conversation_key "
            "WHERE m.type = 'CHAN' AND m.outgoing = 0 AND c.muted = 0 "
            "AND m.received_at > ? AND m.received_at <= ? "
            "GROUP BY c.key ORDER BY n DESC LIMIT ?",
            (start, end, limit),
        )
        return [ReportChannel(key=r[0], name=r[1], count=r[2]) for r in rows]

    @staticmethod
    async def get_new_nodes(start: int, end: int, *, limit: int) -> tuple[int, list[ReportNode]]:
        """How many contacts were first heard in the period, and the first of them."""
        match = "FROM contacts WHERE first_seen > ? AND first_seen <= ? AND name IS NOT NULL"
        rows = await _rows(
            f"SELECT public_key, name, type, last_seen {match} "
            "ORDER BY type = ? DESC, first_seen DESC LIMIT ?",
            (start, end, CONTACT_TYPE_REPEATER, limit),
        )
        return await _count(f"SELECT COUNT(*) {match}", (start, end)), _nodes(rows)

    @staticmethod
    async def get_quiet_nodes(
        start: int, end: int, *, min_adverts: int, min_span: int, limit: int
    ) -> tuple[int, list[ReportNode]]:
        """Well-known contacts last heard in the period: how many, and the first of them."""
        match = """
            FROM contacts c JOIN (
                SELECT public_key, SUM(heard_count) AS heard FROM contact_advert_paths
                GROUP BY public_key
            ) p ON p.public_key = c.public_key
            WHERE c.last_seen > ? AND c.last_seen <= ? AND c.name IS NOT NULL
              AND p.heard >= ? AND c.last_seen - c.first_seen >= ?
        """
        params = (start, end, min_adverts, min_span)
        rows = await _rows(
            f"SELECT c.public_key, c.name, c.type, c.last_seen {match} "
            "ORDER BY c.favorite DESC, c.type = ? DESC, p.heard DESC LIMIT ?",
            (*params, CONTACT_TYPE_REPEATER, limit),
        )
        return await _count(f"SELECT COUNT(*) {match}", params), _nodes(rows)

    @staticmethod
    async def get_route_changes(
        start: int, *, min_adverts: int, limit: int
    ) -> list[ReportRouteChange]:
        """Repeaters and favorites whose fewest hops differ before and since ``start``.

        A route counts once heard ``min_adverts`` times. The old shortest route
        counts as current while it is still heard.
        """
        rows = await _rows(
            """
            SELECT c.public_key, c.name,
                   MIN(CASE WHEN p.first_seen <= ? THEN p.path_len END) AS was,
                   MIN(CASE WHEN p.last_seen > ? THEN p.path_len END) AS is_now
            FROM contact_advert_paths p JOIN contacts c ON c.public_key = p.public_key
            WHERE p.heard_count >= ? AND c.name IS NOT NULL AND (c.type = ? OR c.favorite = 1)
            GROUP BY c.public_key
            HAVING was IS NOT NULL AND is_now IS NOT NULL AND was != is_now
            ORDER BY c.favorite DESC, ABS(is_now - was) DESC, c.name LIMIT ?
            """,
            (start, start, min_adverts, CONTACT_TYPE_REPEATER, limit),
        )
        return [
            ReportRouteChange(public_key=r[0], name=r[1], before=r[2], after=r[3]) for r in rows
        ]
