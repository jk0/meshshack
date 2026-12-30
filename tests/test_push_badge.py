"""The number on the app's icon that each push carries."""

import json
from unittest.mock import AsyncMock, patch

import pytest

from app.push.badge import get_badge_count
from app.push.manager import PushManager
from app.repository import (
    AppSettingsRepository,
    ChannelRepository,
    ContactRepository,
    MessageRepository,
)

PUSHED, OTHER = "AB" * 16, "CD" * 16
PERSON, REPEATER, ROOM = "aa" * 32, "bb" * 32, "cc" * 32


async def _receive(msg_type: str, key: str, *texts: str) -> None:
    for i, text in enumerate(texts):
        await MessageRepository.create(
            msg_type=msg_type,
            text=text,
            conversation_key=key,
            sender_timestamp=1000 + i,
            received_at=1000 + i,
        )


async def _fill() -> None:
    for key in (PUSHED, OTHER):
        await ChannelRepository.upsert(key=key, name=f"#{key[:2]}")
    for key, kind in ((PERSON, 1), (REPEATER, 2), (ROOM, 3)):
        await ContactRepository.upsert({"public_key": key, "name": key[:4], "type": kind})
    await _receive("CHAN", PUSHED, "Al: one", "Al: two")
    await _receive("CHAN", OTHER, "Al: three", "Al: net tonight", "Al: four")
    await _receive("PRIV", PERSON, "hi", "there")
    await _receive("PRIV", REPEATER, "ok")
    await _receive("PRIV", ROOM, "hello", "net soon")
    await AppSettingsRepository.toggle_push_conversation(f"channel-{PUSHED}")
    await AppSettingsRepository.update(watch_words=["net"])


async def _sent(send) -> dict:
    sub = {"id": "s1", "endpoint": "https://push.example/1", "p256dh": "k", "auth": "a"}
    manager = PushManager()
    send_one = AsyncMock()
    with (
        patch(
            "app.push.manager.PushSubscriptionRepository.get_all",
            new=AsyncMock(return_value=[sub]),
        ),
        patch("app.push.manager.get_vapid_private_key", return_value="key"),
        patch.object(manager, "_send_one", new=send_one),
    ):
        await send(manager)
    return json.loads(send_one.await_args.args[1])


@pytest.mark.asyncio
async def test_counts_what_can_notify(test_db):
    await _fill()
    assert await get_badge_count() == 2
    await AppSettingsRepository.update(push_mentions=True)
    # 2 pushed + 2 from a person + the mentions in a channel and a room.
    assert await get_badge_count() == 6
    await ChannelRepository.update_last_read_at(PUSHED, 5000)
    assert await get_badge_count() == 4


@pytest.mark.asyncio
async def test_each_push_carries_the_count(test_db):
    await _fill()
    msg = {"type": "CHAN", "conversation_key": PUSHED, "id": 2, "text": "Al: two"}
    assert (await _sent(lambda m: m.dispatch_message(msg)))["badge_count"] == 2
    assert (await _sent(lambda m: m.send_notice("Title", "Body")))["badge_count"] == 2


@pytest.mark.asyncio
async def test_a_mention_in_a_muted_channel_still_shows_one(test_db):
    await AppSettingsRepository.update(push_mentions=True, watch_words=["net"])
    msg = {"type": "CHAN", "conversation_key": OTHER, "id": 1, "text": "Al: net tonight"}
    assert (await _sent(lambda m: m.dispatch_message(msg)))["badge_count"] == 1
    assert (await _sent(lambda m: m.send_notice("Title", "Body")))["badge_count"] == 0


@pytest.mark.asyncio
async def test_a_failed_count_does_not_stop_the_push(test_db):
    with patch("app.push.manager.get_badge_count", new=AsyncMock(side_effect=RuntimeError)):
        payload = await _sent(lambda m: m.send_notice("Title", "Body"))
    assert payload["title"] == "Title" and "badge_count" not in payload
