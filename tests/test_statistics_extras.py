"""Heard-direct list and per-channel activity statistics."""

import time

import pytest

from app.models import ContactUpsert
from app.repository import ContactRepository, StatisticsRepository

CHAN = "AB" * 16


async def _advert_path(db, key: str, path_len: int, last_seen: int, heard: int = 1) -> None:
    async with db.tx() as conn:
        await conn.execute(
            "INSERT INTO contact_advert_paths (public_key, path_hex, path_len, first_seen, "
            "last_seen, heard_count) VALUES (?, ?, ?, ?, ?, ?)",
            (
                key,
                "" if path_len == 0 else "11" * path_len,
                path_len,
                last_seen - 100,
                last_seen,
                heard,
            ),
        )


async def _chan(db, received_at: int, sender: str | None, outgoing: bool = False) -> None:
    async with db.tx() as conn:
        await conn.execute(
            "INSERT INTO messages (type, conversation_key, text, received_at, outgoing, "
            "sender_name, sender_timestamp) VALUES ('CHAN', ?, 'x', ?, ?, ?, ?)",
            (CHAN, received_at, int(outgoing), sender, received_at),
        )


@pytest.mark.asyncio
async def test_heard_direct_lists_zero_hop_nodes_only(test_db):
    now = int(time.time())
    near = "aa" * 32
    far = "bb" * 32
    await ContactRepository.upsert(ContactUpsert(public_key=near, name="Near", type=2))
    await ContactRepository.upsert(ContactUpsert(public_key=far, name="Far", type=2))
    await ContactRepository.upsert(ContactUpsert(public_key="cc" * 32, name="Old", type=2))
    await _advert_path(test_db, near, 0, now - 60, heard=12)
    await _advert_path(test_db, far, 3, now - 30)
    await _advert_path(test_db, "cc" * 32, 0, now - 30 * 86400)  # too old

    rows = await StatisticsRepository.get_heard_direct(now - 7 * 86400)

    assert [(r["public_key"], r["name"], r["heard_count"]) for r in rows] == [(near, "Near", 12)]


@pytest.mark.asyncio
async def test_channel_activity_by_local_hour_and_sender(test_db):
    day = 1_766_016_000  # a UTC midnight
    since = day - 86400
    await _chan(test_db, day + 13 * 3600, "Al")
    await _chan(test_db, day + 13 * 3600 + 60, "Al")
    await _chan(test_db, day + 2 * 3600, "Bo")
    await _chan(test_db, day + 2 * 3600 + 5, None, outgoing=True)

    # Viewer five hours behind UTC: 13:00 UTC is 08:00 local.
    data = await StatisticsRepository.get_channel_activity(CHAN, since, -300)

    assert data["total"] == 4
    assert data["by_hour"][8] == 2
    assert data["by_hour"][21] == 2  # 02:00 UTC is 21:00 the day before
    assert data["top_senders"][0] == {
        "name": "Al",
        "is_you": False,
        "count": 2,
        "last_at": day + 13 * 3600 + 60,
    }
    assert {"name": None, "is_you": True, "count": 1, "last_at": day + 2 * 3600 + 5} in data[
        "top_senders"
    ]
