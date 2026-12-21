"""No push for a conversation someone is reading."""

import json
from unittest.mock import AsyncMock, patch

import pytest

from app import websocket
from app.push.manager import PushManager
from app.repository import AppSettingsRepository
from app.routers.ws import _note_viewing
from app.websocket import WebSocketManager

CHAN = "AB" * 16


@pytest.fixture
def manager():
    manager = WebSocketManager()
    with patch("app.routers.ws.ws_manager", manager), patch("app.push.manager.ws_manager", manager):
        yield manager


async def _pushed() -> bool:
    push = PushManager()
    with patch.object(push, "_deliver", new=AsyncMock()) as deliver:
        await push.dispatch_message(
            {"id": 9, "type": "CHAN", "conversation_key": CHAN, "text": "Al: hi"}
        )
    return deliver.await_count > 0


async def test_only_the_conversation_being_read_stays_quiet(test_db, manager, monkeypatch):
    await AppSettingsRepository.toggle_push_conversation(f"channel-{CHAN}")
    tab = AsyncMock()
    await manager.connect(tab)
    assert await _pushed()

    _note_viewing(tab, f'{{"type":"viewing","conversation":"channel-{CHAN}"}}')
    assert not await _pushed()
    _note_viewing(tab, '{"type":"viewing","conversation":"channel-other"}')
    assert await _pushed()
    _note_viewing(tab, f'{{"type":"viewing","conversation":"channel-{CHAN}"}}')
    _note_viewing(tab, '{"type":"viewing","conversation":null}')
    assert await _pushed()

    # A tab that stopped saying so, or closed, no longer counts.
    _note_viewing(tab, f'{{"type":"viewing","conversation":"channel-{CHAN}"}}')
    with monkeypatch.context() as patched:
        patched.setattr(websocket, "VIEWING_SECONDS", -1)
        assert await _pushed()
    await manager.disconnect(tab)
    assert await _pushed()


def test_nonsense_is_ignored(manager):
    for data in ("x", "[]", "1", '{"type":"other"}', '{"type":"viewing","conversation":5}'):
        _note_viewing(AsyncMock(), data)
    assert manager._viewing == {}


async def test_a_long_notice_fits_in_a_push():
    push = PushManager()
    with patch.object(push, "_deliver", new=AsyncMock()) as deliver:
        await push.send_notice("While it was quiet", "⚠️ Wind Advisory. " * 200)
    assert len(deliver.await_args.args[0].encode()) < 3900
    assert json.loads(deliver.await_args.args[0])["body"].endswith("…")
