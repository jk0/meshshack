"""Web Push for mentions: any channel, muted ones included, when turned on."""

import asyncio
from unittest.mock import AsyncMock, patch

import pytest

from app.push.manager import PushManager
from app.repository import AppSettingsRepository

CHAN = "AB" * 16
SUB = {"id": "s1", "endpoint": "https://push.example/1", "p256dh": "k", "auth": "a"}


async def _dispatch(text: str, *, name: str = "N0CALL") -> bool:
    manager = PushManager()
    send = AsyncMock()
    with (
        patch("app.routers.messages.current_radio_name", return_value=name),
        patch(
            "app.push.manager.PushSubscriptionRepository.get_all",
            new=AsyncMock(return_value=[SUB]),
        ),
        patch("app.push.manager.get_vapid_private_key", return_value="key"),
        patch.object(manager, "_send_one", new=send),
    ):
        sender = text.split(": ", 1)[0] if ": " in text else "Al"
        await manager.dispatch_message(
            {"type": "CHAN", "conversation_key": CHAN, "text": text, "sender_name": sender}
        )
    return send.await_count > 0


@pytest.mark.asyncio
async def test_off_by_default(test_db):
    assert not await _dispatch("Al: @[N0CALL] you there?")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("text", "sent"),
    [
        ("Al: @[N0CALL] you there?", True),
        ("Al: anyone hear n0call mobile?", True),
        ("Al: N0CALL around?", True),
        ("Al: hello all", False),
        ("N0CALL Mobile: testing the net", False),
        ("N0CALL Mobile: N0CALL here", True),
    ],
)
async def test_mentions_and_name_watch_words_push(test_db, text, sent):
    await AppSettingsRepository.update(push_mentions=True, watch_words=["{name}", "{name} Mobile"])
    assert await _dispatch(text) is sent


@pytest.mark.asyncio
async def test_name_watch_words_wait_for_the_radio_name(test_db):
    await AppSettingsRepository.update(push_mentions=True, watch_words=["{name} Mobile"])
    assert not await _dispatch("Al: my Mobile is charging", name="")


@pytest.mark.asyncio
async def test_muted_push_channel_still_pushes_a_mention(test_db):
    from app.repository import ChannelRepository

    await ChannelRepository.upsert(key=CHAN, name="#local")
    await AppSettingsRepository.toggle_push_conversation(f"channel-{CHAN}")
    with patch(
        "app.push.manager.ChannelRepository.get_by_key",
        new=AsyncMock(return_value=type("C", (), {"muted": True})()),
    ):
        assert not await _dispatch("Al: hello all")
        await AppSettingsRepository.update(push_mentions=True)
        assert await _dispatch("Al: @[N0CALL] ping")


async def _dispatch_priv(key: str, text: str) -> bool:
    manager = PushManager()
    send = AsyncMock()
    with (
        patch("app.routers.messages.current_radio_name", return_value="N0CALL"),
        patch(
            "app.push.manager.PushSubscriptionRepository.get_all",
            new=AsyncMock(return_value=[SUB]),
        ),
        patch("app.push.manager.get_vapid_private_key", return_value="key"),
        patch.object(manager, "_send_one", new=send),
    ):
        await manager.dispatch_message({"type": "PRIV", "conversation_key": key, "text": text})
    return send.await_count > 0


@pytest.mark.asyncio
async def test_dms_from_people_push_but_repeaters_do_not(test_db):
    from app.repository import ContactRepository

    person, repeater, room = "aa" * 32, "bb" * 32, "cc" * 32
    for key, kind in ((person, 1), (repeater, 2), (room, 3)):
        await ContactRepository.upsert({"public_key": key, "name": key[:4], "type": kind})

    assert not await _dispatch_priv(person, "hi")  # switch off
    await AppSettingsRepository.update(push_mentions=True)
    assert await _dispatch_priv(person, "hi")
    assert await _dispatch_priv("dd" * 32, "hi")  # unknown sender: still a DM
    assert not await _dispatch_priv(repeater, "hi")
    assert not await _dispatch_priv(room, "Al: hello room")
    assert await _dispatch_priv(room, "Al: @[N0CALL] see this?")


def test_each_message_gets_its_own_tag():
    import json

    from app.push.manager import _build_payload

    first = json.loads(_build_payload({"type": "CHAN", "conversation_key": CHAN, "id": 1}))
    second = json.loads(_build_payload({"type": "CHAN", "conversation_key": CHAN, "id": 2}))
    assert first["tag"] != second["tag"]
    assert first["tag"].startswith(f"meshcore-channel-{CHAN}")


def test_room_post_names_the_room_and_the_author():
    import json

    from app.push.manager import _build_payload

    room, author = "cc" * 32, "49" * 32
    post = json.loads(
        _build_payload(
            {
                "type": "PRIV",
                "conversation_key": room,
                "sender_key": author,
                "sender_name": "N0CALL Mobile",
                "text": "hello room",
                "id": 5,
            },
            room_name="Valley Room",
        )
    )
    assert post["title"] == "Valley Room"
    assert post["body"] == "N0CALL Mobile: hello room"

    dm = json.loads(
        _build_payload(
            {
                "type": "PRIV",
                "conversation_key": author,
                "sender_key": author,
                "sender_name": "Al",
                "text": "hi",
            }
        )
    )
    assert dm["title"] == "Message from Al"


@pytest.mark.asyncio
async def test_busy_conversation_is_summed_up_but_mentions_are_not_held(test_db):
    import json

    from app.push import manager as push_module

    await AppSettingsRepository.toggle_push_conversation(f"channel-{CHAN}")
    await AppSettingsRepository.update(push_mentions=True, watch_words=["{name}"])
    manager = PushManager()
    delivered: list[dict] = []

    async def deliver(payload: str) -> None:
        delivered.append(json.loads(payload))

    msg = {"type": "CHAN", "conversation_key": CHAN, "sender_name": "Al", "channel_name": "#local"}
    with (
        patch("app.routers.messages.current_radio_name", return_value="N0CALL"),
        patch.object(manager, "_deliver", new=deliver),
        patch.object(push_module, "CONVERSATION_COOLDOWN_SECONDS", 1.5),
    ):
        for i, text in enumerate(["Al: one", "Al: two", "Al: three", "Al: N0CALL look"]):
            await manager.dispatch_message({**msg, "id": i, "text": text, "received_at": 100 + i})
        assert [d["received_at"] for d in delivered] == [100, 103]
        assert [d["body"] for d in delivered] == ["Al: one", "Al: N0CALL look"]

        await asyncio.sleep(2)
        assert delivered[-1]["body"] == "2 more new messages"
        assert delivered[-1]["title"] == "#local"
        assert delivered[-1]["received_at"] == 102


@pytest.mark.asyncio
async def test_a_flood_of_dms_is_summed_up_after_the_first_few(test_db):
    import json

    from app.push import manager as push_module

    await AppSettingsRepository.update(push_mentions=True)
    manager = PushManager()
    delivered: list[dict] = []

    async def deliver(payload: str) -> None:
        delivered.append(json.loads(payload))

    sender = "aa" * 32
    with (
        patch.object(manager, "_deliver", new=deliver),
        patch.object(push_module, "CONVERSATION_COOLDOWN_SECONDS", 1.5),
    ):
        for i in range(push_module.URGENT_PER_COOLDOWN + 2):
            await manager.dispatch_message(
                {
                    "type": "PRIV",
                    "conversation_key": sender,
                    "sender_key": sender,
                    "id": i,
                    "sender_name": "Al",
                    "text": f"spam {i}",
                }
            )
        assert len(delivered) == push_module.URGENT_PER_COOLDOWN
        for _ in range(100):  # Up to 10 s, for a busy machine.
            if len(delivered) > push_module.URGENT_PER_COOLDOWN:
                break
            await asyncio.sleep(0.1)
        assert delivered[-1]["body"] == "2 more new messages"
        assert delivered[-1]["title"] == "Message from Al"


@pytest.mark.asyncio
async def test_a_blocked_sender_never_pushes(test_db):
    await AppSettingsRepository.update(push_mentions=True)
    assert await _dispatch("Al: @[N0CALL] ping")
    await AppSettingsRepository.toggle_blocked_name("Al")
    assert not await _dispatch("Al: @[N0CALL] ping")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status", "gone"), [(410, True), (404, True), (403, False), (429, False), (500, False)]
)
async def test_only_a_device_that_is_gone_is_dropped(status, gone):
    import requests
    from pywebpush import WebPushException

    response = requests.Response()
    response.status_code = status
    failure = WebPushException("refused", response=response)
    with (
        patch("app.push.manager.send_push", new=AsyncMock(side_effect=failure)),
        patch("app.push.manager.get_vapid_claims", return_value={}),
    ):
        result = await PushManager()._send_one(SUB, "{}", "key")
    assert (result.success, result.expired) == (False, gone)
    assert result.temporary == (status in (429, 500))
