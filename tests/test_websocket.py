"""Tests for WebSocket manager functionality."""

import asyncio
import json
from unittest.mock import AsyncMock, patch

import pytest

from app.websocket import SEND_TIMEOUT_SECONDS, WebSocketManager


@pytest.fixture
def ws_manager():
    """Create a fresh WebSocketManager for each test."""
    return WebSocketManager()


@pytest.fixture
def mock_websocket():
    """Create a mock WebSocket connection."""
    ws = AsyncMock()
    ws.send_text = AsyncMock()
    return ws


class TestWebSocketBroadcast:
    """Tests for the broadcast functionality."""

    @pytest.mark.asyncio
    async def test_broadcast_sends_to_all_clients(self, ws_manager: WebSocketManager):
        """Broadcast should send message to all connected clients."""
        ws1 = AsyncMock()
        ws2 = AsyncMock()
        ws1.accept = AsyncMock()
        ws2.accept = AsyncMock()

        await ws_manager.connect(ws1)
        await ws_manager.connect(ws2)

        await ws_manager.broadcast("test", {"key": "value"})

        # Both clients should receive the message
        ws1.send_text.assert_called_once()
        ws2.send_text.assert_called_once()

        # Verify the message format
        import json

        expected = json.dumps({"type": "test", "data": {"key": "value"}})
        ws1.send_text.assert_called_with(expected)
        ws2.send_text.assert_called_with(expected)

    @pytest.mark.asyncio
    async def test_broadcast_removes_failed_clients(self, ws_manager: WebSocketManager):
        """Clients that fail to receive should be removed."""
        good_ws = AsyncMock()
        bad_ws = AsyncMock()
        good_ws.accept = AsyncMock()
        bad_ws.accept = AsyncMock()
        bad_ws.send_text.side_effect = Exception("Connection closed")

        await ws_manager.connect(good_ws)
        await ws_manager.connect(bad_ws)

        assert len(ws_manager.active_connections) == 2

        await ws_manager.broadcast("test", {})

        # Bad client should be removed
        assert len(ws_manager.active_connections) == 1
        assert good_ws in ws_manager.active_connections
        assert bad_ws not in ws_manager.active_connections
        # ...and closed, so it reconnects instead of idling on a dead feed
        bad_ws.close.assert_awaited_once_with(code=1011)
        good_ws.close.assert_not_called()

    @pytest.mark.asyncio
    async def test_broadcast_survives_close_failures(self, ws_manager: WebSocketManager):
        """A failed client whose close() raises or hangs must not break broadcasts."""
        raising_ws = AsyncMock()
        raising_ws.send_text.side_effect = Exception("gone")
        raising_ws.close.side_effect = RuntimeError("already closed")
        hanging_ws = AsyncMock()
        hanging_ws.send_text.side_effect = Exception("stalled")

        async def hang(code):
            await asyncio.Event().wait()

        hanging_ws.close.side_effect = hang

        await ws_manager.connect(raising_ws)
        await ws_manager.connect(hanging_ws)

        with patch("app.websocket.CLOSE_TIMEOUT_SECONDS", 0.01):
            await asyncio.wait_for(ws_manager.broadcast("test", {}), timeout=2)

        assert ws_manager.active_connections == []

    @pytest.mark.asyncio
    async def test_broadcast_handles_timeout(self, ws_manager: WebSocketManager):
        """Clients that timeout should be removed."""
        good_ws = AsyncMock()
        slow_ws = AsyncMock()
        good_ws.accept = AsyncMock()
        slow_ws.accept = AsyncMock()

        # Make slow_ws hang indefinitely
        async def slow_send(_):
            await asyncio.sleep(SEND_TIMEOUT_SECONDS + 1)

        slow_ws.send_text.side_effect = slow_send

        await ws_manager.connect(good_ws)
        await ws_manager.connect(slow_ws)

        assert len(ws_manager.active_connections) == 2

        # Broadcast should complete despite slow client (due to timeout)
        await ws_manager.broadcast("test", {})

        # Slow client should be removed due to timeout
        assert len(ws_manager.active_connections) == 1
        assert good_ws in ws_manager.active_connections

    @pytest.mark.asyncio
    async def test_broadcast_concurrent_sends(self, ws_manager: WebSocketManager):
        """Verify that sends happen concurrently, not sequentially."""
        call_times = []

        async def record_send_time(ws_name):
            async def _send(_):
                call_times.append((ws_name, asyncio.get_event_loop().time()))
                await asyncio.sleep(0.1)  # Simulate some work

            return _send

        ws1 = AsyncMock()
        ws2 = AsyncMock()
        ws3 = AsyncMock()
        ws1.accept = AsyncMock()
        ws2.accept = AsyncMock()
        ws3.accept = AsyncMock()

        ws1.send_text.side_effect = await record_send_time("ws1")
        ws2.send_text.side_effect = await record_send_time("ws2")
        ws3.send_text.side_effect = await record_send_time("ws3")

        await ws_manager.connect(ws1)
        await ws_manager.connect(ws2)
        await ws_manager.connect(ws3)

        start_time = asyncio.get_event_loop().time()
        await ws_manager.broadcast("test", {})
        elapsed = asyncio.get_event_loop().time() - start_time

        # If sequential: 3 * 0.1 = 0.3s
        # If concurrent: ~0.1s
        # Allow some margin for test overhead
        assert elapsed < 0.2, f"Sends should be concurrent, took {elapsed}s"

    @pytest.mark.asyncio
    async def test_broadcast_does_not_block_on_slow_client(self, ws_manager: WebSocketManager):
        """A slow client should not block messages to fast clients."""
        fast_ws = AsyncMock()
        slow_ws = AsyncMock()
        fast_ws.accept = AsyncMock()
        slow_ws.accept = AsyncMock()

        fast_received_at = None
        slow_received_at = None

        async def fast_send(_):
            nonlocal fast_received_at
            fast_received_at = asyncio.get_event_loop().time()

        async def slow_send(_):
            nonlocal slow_received_at
            await asyncio.sleep(0.2)  # Slow client
            slow_received_at = asyncio.get_event_loop().time()

        fast_ws.send_text.side_effect = fast_send
        slow_ws.send_text.side_effect = slow_send

        await ws_manager.connect(slow_ws)
        await ws_manager.connect(fast_ws)

        start_time = asyncio.get_event_loop().time()
        await ws_manager.broadcast("test", {})

        # Fast client should receive message quickly, not waiting for slow client
        assert fast_received_at is not None
        assert fast_received_at - start_time < 0.1, "Fast client was blocked by slow client"

    @pytest.mark.asyncio
    async def test_broadcast_empty_connections(self, ws_manager: WebSocketManager):
        """Broadcast should handle empty connection list gracefully."""
        # Should not raise
        await ws_manager.broadcast("test", {"data": "value"})


class TestWebSocketConnectionManagement:
    """Tests for connection/disconnection."""

    @pytest.mark.asyncio
    async def test_connect_adds_to_list(self, ws_manager: WebSocketManager, mock_websocket):
        """Connect should add websocket to active connections."""
        assert len(ws_manager.active_connections) == 0

        await ws_manager.connect(mock_websocket)

        assert len(ws_manager.active_connections) == 1
        assert mock_websocket in ws_manager.active_connections

    @pytest.mark.asyncio
    async def test_disconnect_removes_from_list(self, ws_manager: WebSocketManager, mock_websocket):
        """Disconnect should remove websocket from active connections."""
        await ws_manager.connect(mock_websocket)
        assert len(ws_manager.active_connections) == 1

        await ws_manager.disconnect(mock_websocket)

        assert len(ws_manager.active_connections) == 0

    @pytest.mark.asyncio
    async def test_disconnect_nonexistent_is_safe(
        self, ws_manager: WebSocketManager, mock_websocket
    ):
        """Disconnecting a non-connected websocket should not raise."""
        # Should not raise
        await ws_manager.disconnect(mock_websocket)
        assert len(ws_manager.active_connections) == 0


class TestBroadcastEventFanout:
    """Test that broadcast_event dispatches to WS and fanout manager."""

    @pytest.mark.asyncio
    async def test_broadcast_event_dispatches_to_ws_and_fanout(self):
        """broadcast_event creates a WS task and dispatches to fanout manager."""
        from app.websocket import broadcast_event

        with (
            patch("app.websocket.ws_manager") as mock_ws,
            patch("app.fanout.manager.fanout_manager") as mock_fm,
        ):
            mock_ws.broadcast = AsyncMock()
            mock_fm.broadcast_message = AsyncMock()

            broadcast_event("message", {"id": 1, "text": "hello"})

            # Let the asyncio tasks run
            await asyncio.sleep(0)

            mock_ws.broadcast.assert_called_once_with("message", {"id": 1, "text": "hello"})
            mock_fm.broadcast_message.assert_called_once_with({"id": 1, "text": "hello"})

    @pytest.mark.asyncio
    async def test_broadcast_event_raw_packet_dispatches_to_fanout(self):
        """broadcast_event for raw_packet dispatches to fanout broadcast_raw."""
        from app.websocket import broadcast_event

        with (
            patch("app.websocket.ws_manager") as mock_ws,
            patch("app.fanout.manager.fanout_manager") as mock_fm,
        ):
            mock_ws.broadcast = AsyncMock()
            mock_fm.broadcast_raw = AsyncMock()

            broadcast_event("raw_packet", {"data": "ff00"})
            await asyncio.sleep(0)

            mock_ws.broadcast.assert_called_once()
            mock_fm.broadcast_raw.assert_called_once_with({"data": "ff00"})


class TestTypedEventSerialization:
    """Tests for typed websocket event serialization."""

    def test_dump_ws_event_preserves_optional_message_acked_shape(self):
        from app.events import dump_ws_event

        serialized = dump_ws_event("message_acked", {"message_id": 7, "ack_count": 2})

        assert json.loads(serialized) == {
            "type": "message_acked",
            "data": {"message_id": 7, "ack_count": 2},
        }

    def test_dump_ws_event_falls_back_to_raw_payload_when_validation_fails(self):
        from app.events import dump_ws_event

        serialized = dump_ws_event("message_acked", {"ack_count": 2})

        assert json.loads(serialized) == {
            "type": "message_acked",
            "data": {"ack_count": 2},
        }


class TestDroppedClientsAreClosed:
    @pytest.mark.asyncio
    async def test_failed_client_socket_is_closed(self, ws_manager: WebSocketManager):
        """A dropped client must be closed so it reconnects instead of going stale."""
        good_ws = AsyncMock()
        bad_ws = AsyncMock()
        bad_ws.send_text.side_effect = Exception("too slow")

        await ws_manager.connect(good_ws)
        await ws_manager.connect(bad_ws)
        await ws_manager.broadcast("test", {})

        bad_ws.close.assert_awaited_once()
        good_ws.close.assert_not_called()

    @pytest.mark.asyncio
    async def test_close_errors_are_swallowed(self, ws_manager: WebSocketManager):
        bad_ws = AsyncMock()
        bad_ws.send_text.side_effect = Exception("gone")
        bad_ws.close.side_effect = RuntimeError("already closed")

        await ws_manager.connect(bad_ws)
        await ws_manager.broadcast("test", {})  # must not raise

        assert bad_ws not in ws_manager.active_connections


class TestSpawnBackground:
    @pytest.mark.asyncio
    async def test_task_is_held_until_done(self):
        from app import websocket as ws_module

        gate = asyncio.Event()

        async def job():
            await gate.wait()

        task = ws_module.spawn_background(job())
        assert task in ws_module._background_tasks
        gate.set()
        await task
        await asyncio.sleep(0)  # let the done-callback run
        assert task not in ws_module._background_tasks

    @pytest.mark.asyncio
    async def test_failure_is_logged_with_the_task_name(self, caplog):
        from app import websocket as ws_module

        async def send_to_ntfy():
            raise RuntimeError("ntfy unreachable")

        with caplog.at_level("ERROR", logger="app.websocket"):
            task = ws_module.spawn_background(send_to_ntfy())
            with pytest.raises(RuntimeError):
                await task
            await asyncio.sleep(0)

        [record] = [r for r in caplog.records if "Background task" in r.getMessage()]
        assert "send_to_ntfy" in record.getMessage()
        assert record.exc_info and "ntfy unreachable" in str(record.exc_info[1])
        assert task not in ws_module._background_tasks

    @pytest.mark.asyncio
    async def test_cancelled_task_is_not_logged(self, caplog):
        from app import websocket as ws_module

        with caplog.at_level("ERROR", logger="app.websocket"):
            task = ws_module.spawn_background(asyncio.sleep(10))
            await asyncio.sleep(0)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
            await asyncio.sleep(0)
        assert not [r for r in caplog.records if "Background task" in r.getMessage()]


class TestSendsAreSerializedPerSocket:
    """#25: broadcasts and ping replies must not write one socket at the same time."""

    @pytest.mark.asyncio
    async def test_concurrent_broadcasts_and_pongs_never_overlap(self):
        import asyncio

        from app.websocket import WebSocketManager

        manager = WebSocketManager()
        in_flight = 0
        max_in_flight = 0

        class SlowSocket:
            async def accept(self):
                pass

            async def send_text(self, message):
                nonlocal in_flight, max_in_flight
                in_flight += 1
                max_in_flight = max(max_in_flight, in_flight)
                await asyncio.sleep(0.01)
                in_flight -= 1

        ws = SlowSocket()
        await manager.connect(ws)

        await asyncio.gather(
            manager.broadcast("health", {"n": 1}),
            manager.broadcast("health", {"n": 2}),
            manager.send_text(ws, '{"type":"pong"}'),
            manager.send_personal(ws, "health", {"n": 3}),
        )

        assert max_in_flight == 1

    @pytest.mark.asyncio
    async def test_disconnect_forgets_the_socket_lock(self):
        from app.websocket import WebSocketManager

        manager = WebSocketManager()
        ws = AsyncMock()
        await manager.connect(ws)
        await manager.send_text(ws, "x")
        assert ws in manager._send_locks

        await manager.disconnect(ws)

        assert ws not in manager._send_locks
