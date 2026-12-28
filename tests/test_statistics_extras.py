"""Heard-direct list and per-channel activity statistics."""

import itertools
import json
import time
from types import SimpleNamespace

import pytest

from app.models import ContactUpsert
from app.repository import (
    AppSettingsRepository,
    ChannelRepository,
    ContactRepository,
    StatisticsRepository,
)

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


@pytest.mark.asyncio
async def test_most_hops_takes_each_senders_longest_route(test_db, client):
    now = int(time.time())
    room, friend = "aa" * 32, "bb" * 32
    await ContactRepository.upsert(ContactUpsert(public_key=room, name="Board", type=3))
    await ContactRepository.upsert(ContactUpsert(public_key=friend, name="Cy", type=1))
    await ChannelRepository.upsert(key=CHAN, name="#far")

    def path(hops: int, at: int = now, legacy: bool = False) -> dict:
        entry: dict = {"path": "1122" * hops, "received_at": at}
        return {**entry, "path": "11" * hops} if legacy else {**entry, "path_len": hops}

    numbers = itertools.count()

    async def add(kind, key, sender, paths, at=now, outgoing=0):
        async with test_db.tx() as conn:
            await conn.execute(
                "INSERT INTO messages (type, conversation_key, text, received_at, outgoing, "
                "sender_name, sender_timestamp, paths) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (kind, key, str(next(numbers)), at, outgoing, sender, at, paths),
            )

    await add("CHAN", CHAN, "Al", json.dumps([path(3), path(12)]))
    await add("CHAN", CHAN, "Al", json.dumps([path(9)]))
    await add("CHAN", CHAN, "Old", json.dumps([path(20, now - 9 * 86400)]), at=now - 9 * 86400)
    await add("CHAN", CHAN, "Near", json.dumps([path(0)]))
    await add("CHAN", CHAN, "Broken", "not json")
    await add("CHAN", CHAN, "Blocked", json.dumps([path(30)]))
    await add("CHAN", CHAN, "Me", json.dumps([path(40)]), outgoing=1)
    await add("PRIV", room, "Bo", json.dumps([path(5)]))
    await add("PRIV", friend, None, json.dumps([path(4, legacy=True)]))
    await AppSettingsRepository.update(blocked_names=["Blocked"])

    async def listed(days: int):
        response = await client.get(f"/api/statistics/most-hops?days={days}")
        assert response.status_code == 200
        return [
            (e["hops"], e["sender_name"], e["conversation_name"])
            for e in response.json()["entries"]
        ]

    week = [(12, "Al", "#far"), (5, "Bo", "Board"), (4, "Cy", None)]
    assert await listed(7) == week
    assert await listed(0) == [(20, "Old", "#far"), *week]


@pytest.mark.asyncio
async def test_longest_range_ranks_by_average_link(test_db, client, monkeypatch):
    now = int(time.time())
    here = {"adv_lat": 0.0, "adv_lon": 10.0}
    monkeypatch.setattr(
        "app.routers.statistics.radio_manager",
        SimpleNamespace(meshcore=SimpleNamespace(self_info=here)),
    )

    async def node(key: str, name: str, lon: float | None, hops: int, at: int = now, type=2):
        await ContactRepository.upsert(
            ContactUpsert(
                public_key=key * 32, name=name, type=type, lat=None if lon is None else 0.0, lon=lon
            )
        )
        await _advert_path(test_db, key * 32, hops, at)

    # One degree is about 111 km here.
    await node("aa", "Few", 12.0, 1)
    await _advert_path(test_db, "aa" * 32, 5, now)  # a longer route does not count
    await node("bb", "Farther", 13.0, 5)
    await node("cc", "Board", 14.0, 9, type=3)
    await node("dd", "Traveller", 14.0, 0, type=1)  # people move
    await node("ee", "Nowhere", None, 0)
    await node("ff", "Wrong", 90.0, 1)
    await node("a1", "Blocked", 14.0, 1)
    await node("a2", "Old", 13.0, 1, at=now - 9 * 86400)
    await AppSettingsRepository.update(blocked_names=["Blocked"])

    async def listed(days: int):
        response = await client.get(f"/api/statistics/longest-range?days={days}")
        assert response.status_code == 200
        assert response.json()["located"]
        return [(e["name"], e["hops"]) for e in response.json()["entries"]]

    week = [("Few", 1), ("Farther", 5), ("Board", 9)]
    assert await listed(7) == week
    assert await listed(0) == [("Old", 1), *week]

    here.clear()
    answer = (await client.get("/api/statistics/longest-range")).json()
    assert (answer["located"], answer["entries"]) == (False, [])
