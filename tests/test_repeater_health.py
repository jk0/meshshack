"""Repeater relay health: flag a repeater whose share of traffic collapses."""

import json
from unittest.mock import patch

import pytest

from app.models import ContactUpsert
from app.repository import ContactRepository
from app.services.repeater_health import (
    RECENT_SECONDS,
    RepeaterHealthMonitor,
    compute_repeater_health,
    compute_repeater_relay_history,
)

NOW = 1_800_000_000
GOOD = "aa"  # a repeater that keeps relaying
DEAF = "bb"  # a repeater that stops


async def _message(db, received_at: int, last_hops: list[str], n: int) -> None:
    paths = json.dumps(
        [
            {"path": "11" * (len(hop) // 2) + hop, "received_at": received_at, "path_len": 2}
            for hop in last_hops
        ]
    )
    async with db.tx() as conn:
        await conn.execute(
            "INSERT INTO messages (type, conversation_key, text, received_at, outgoing, paths, "
            "sender_timestamp) VALUES ('CHAN', 'K', ?, ?, 0, ?, ?)",
            (f"m{n}", received_at, paths, received_at),
        )


async def _history(db, *, deaf_recently: bool) -> None:
    n = 0
    # A week of baseline: both repeaters relay most messages.
    for i in range(100):
        n += 1
        await _message(db, NOW - RECENT_SECONDS - 3600 - i * 3000, [GOOD, DEAF], n)
    # Recent hours: the deaf one stops (or not).
    for i in range(30):
        n += 1
        hops = [GOOD] if deaf_recently else [GOOD, DEAF]
        await _message(db, NOW - 60 - i * 300, hops, n)


@pytest.mark.asyncio
async def test_flags_a_repeater_whose_share_collapses(test_db):
    await ContactRepository.upsert(
        ContactUpsert(public_key=DEAF + "cc" * 31, name="Hilltop", type=2)
    )
    await _history(test_db, deaf_recently=True)

    health = {h.prefix: h for h in await compute_repeater_health(NOW)}

    assert health[DEAF].status == "quiet"
    assert health[DEAF].name == "Hilltop"
    assert health[DEAF].recent_count == 0
    assert health[GOOD].status == "ok"


@pytest.mark.asyncio
async def test_a_healthy_repeater_is_ok(test_db):
    await _history(test_db, deaf_recently=False)
    health = {h.prefix: h for h in await compute_repeater_health(NOW)}
    assert health[DEAF].status == "ok"


@pytest.mark.asyncio
async def test_too_little_data_is_not_flagged(test_db):
    for i in range(5):
        await _message(test_db, NOW - RECENT_SECONDS - 100 - i, [DEAF], i)
    health = {h.prefix: h for h in await compute_repeater_health(NOW)}
    assert health[DEAF].status == "not_enough_data"


@pytest.mark.asyncio
async def test_alerts_once_per_quiet_spell_then_on_recovery(test_db):
    await _history(test_db, deaf_recently=True)
    monitor = RepeaterHealthMonitor()

    with (
        patch("app.websocket.broadcast_error") as error,
        patch("app.websocket.broadcast_success") as success,
    ):
        await monitor.check_once(NOW)
        await monitor.check_once(NOW)
        assert error.call_count == 1
        assert "repeater bb is relaying much less than usual" in error.call_args.args[0]

        # It comes back: new recent traffic through it.
        for i in range(40):
            await _message(test_db, NOW + 10 + i, [GOOD, DEAF], 1000 + i)
        await monitor.check_once(NOW + 100)
        success.assert_called_once()


@pytest.mark.asyncio
async def test_one_repeater_under_several_hash_widths_is_one_row(test_db):
    await ContactRepository.upsert(
        ContactUpsert(public_key=DEAF + "cc" * 31, name="Hilltop", type=2)
    )
    await _message(test_db, NOW - 100, [DEAF], 1)
    await _message(test_db, NOW - 200, [DEAF + "cc"], 2)

    rows = [h for h in await compute_repeater_health(NOW) if h.name == "Hilltop"]

    assert len(rows) == 1
    assert rows[0].recent_count == 2
    assert rows[0].prefix == DEAF + "cc"


@pytest.mark.asyncio
async def test_shared_short_hash_goes_to_the_repeater_heard_direct(test_db):
    from app.repository import ContactAdvertPathRepository

    near = "10" + "92" * 31
    far = "10" + "34" * 31
    for key, name in ((near, "Near"), (far, "Far")):
        await ContactRepository.upsert(ContactUpsert(public_key=key, name=name, type=2))
    await ContactAdvertPathRepository.record_observation(near, "", NOW - 3600, hop_count=0)
    await ContactAdvertPathRepository.record_observation(far, "aabbcc", NOW - 3600, hop_count=3)
    await _message(test_db, NOW - 100, ["10"], 1)  # 1-byte hash: Near or Far
    await _message(test_db, NOW - 200, ["1092"], 2)  # 2-byte hash: Near

    rows = {h.name: h for h in await compute_repeater_health(NOW)}

    assert rows["Near"].recent_count == 2
    assert "Far" not in rows
    assert all(h.name for h in rows.values())


@pytest.mark.asyncio
async def test_relay_history_shows_the_day_a_repeater_went_deaf(test_db):
    await ContactRepository.upsert(
        ContactUpsert(public_key=DEAF + "cc" * 31, name="Hilltop", type=2)
    )
    n = 0
    for day in range(3):
        for i in range(10):
            n += 1
            hops = [GOOD] if day == 2 else [GOOD, DEAF]
            await _message(test_db, NOW - (2 - day) * 86400 - 3600 - i * 60, hops, n)

    windows = await compute_repeater_relay_history(
        public_key=DEAF + "cc" * 31, prefix=DEAF, days=3, now=NOW
    )

    assert [(w.count, w.total) for w in windows] == [(10, 10), (10, 10), (0, 10)]
    assert windows[0].start == NOW - 3 * 86400


@pytest.mark.asyncio
async def test_relaying_alerts_can_be_off(test_db):
    from app.repository import AppSettingsRepository

    await _history(test_db, deaf_recently=True)
    await AppSettingsRepository.update(alert_kinds={"relaying": False})
    with patch("app.websocket.broadcast_error") as error:
        await RepeaterHealthMonitor().check_once(NOW)
    error.assert_not_called()
