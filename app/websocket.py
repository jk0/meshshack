"""WebSocket manager for real-time updates."""

import asyncio
import logging
import time
from typing import Any

from fastapi import WebSocket

from app.events import dump_ws_event

logger = logging.getLogger(__name__)

# Timeout for individual WebSocket send operations (seconds)
# Prevents a slow client from blocking broadcasts to other clients
SEND_TIMEOUT_SECONDS = 5.0
# close() waits for the same stalled write buffer, so it needs its own bound.
CLOSE_TIMEOUT_SECONDS = 1.0
# A client repeats what it shows every 30 s; without that, it no longer counts
# (a suspended phone tab can keep its socket for minutes).
VIEWING_SECONDS = 75.0


class WebSocketManager:
    """Manages WebSocket connections and broadcasts events."""

    def __init__(self):
        self.active_connections: list[WebSocket] = []
        self._lock = asyncio.Lock()
        # One send at a time per socket. Broadcasts, the initial health event and
        # ping replies run in different tasks; not every WebSocket implementation
        # tolerates concurrent writes on one socket (#25).
        self._send_locks: dict[WebSocket, asyncio.Lock] = {}
        # The conversation someone is reading on each client, and since when.
        self._viewing: dict[WebSocket, tuple[str, float]] = {}

    def set_viewing(self, websocket: WebSocket, state_key: str | None) -> None:
        """Note the conversation in front of an active user on this client, or none."""
        if state_key:
            self._viewing[websocket] = (state_key.lower(), time.monotonic())
        else:
            self._viewing.pop(websocket, None)

    def is_viewed(self, state_key: str) -> bool:
        """Whether someone is reading this conversation right now."""
        since = time.monotonic() - VIEWING_SECONDS
        return any(
            key == state_key.lower() and at > since and client in self.active_connections
            for client, (key, at) in self._viewing.items()
        )

    async def send_text(self, websocket: WebSocket, message: str) -> None:
        """Write to one socket, serialized with every other write to it."""
        lock = self._send_locks.setdefault(websocket, asyncio.Lock())
        async with lock:
            await websocket.send_text(message)

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        async with self._lock:
            self.active_connections.append(websocket)
        logger.info("WebSocket client connected (%d total)", len(self.active_connections))

    async def disconnect(self, websocket: WebSocket) -> None:
        async with self._lock:
            if websocket in self.active_connections:
                self.active_connections.remove(websocket)
            self._send_locks.pop(websocket, None)
            self._viewing.pop(websocket, None)
        logger.info("WebSocket client disconnected (%d remaining)", len(self.active_connections))

    async def broadcast(self, event_type: str, data: Any) -> None:
        """Broadcast an event to all connected clients.

        Uses a copy-then-send pattern to avoid holding the lock during I/O:
        1. Copy connection list while holding lock
        2. Release lock before sending
        3. Send to all clients concurrently with timeout
        4. Re-acquire lock to drop failed clients, then close them so they reconnect
        """
        message = dump_ws_event(event_type, data)

        # Copy connection list under lock to avoid holding lock during I/O
        async with self._lock:
            connections = list(self.active_connections)

        if not connections:
            return

        # Send to all clients concurrently, collect failures
        disconnected: list[WebSocket] = []

        async def send_to_client(connection: WebSocket) -> None:
            try:
                # Timeout prevents blocking on slow/unresponsive clients
                await asyncio.wait_for(
                    self.send_text(connection, message), timeout=SEND_TIMEOUT_SECONDS
                )
            except TimeoutError:
                logger.debug("Timeout sending to WebSocket client, marking disconnected")
                disconnected.append(connection)
            except Exception as e:
                logger.debug("Failed to send to client: %s", e)
                disconnected.append(connection)

        # Send to all clients concurrently
        await asyncio.gather(*[send_to_client(conn) for conn in connections])

        # Clean up disconnected clients (re-acquire lock)
        if disconnected:
            async with self._lock:
                for conn in disconnected:
                    if conn in self.active_connections:
                        self.active_connections.remove(conn)
                    self._viewing.pop(conn, None)
                    self._send_locks.pop(conn, None)
            logger.debug("Removed %d disconnected WebSocket clients", len(disconnected))
            await asyncio.gather(*[self._close_failed(conn) for conn in disconnected])

    async def _close_failed(self, connection: WebSocket) -> None:
        """Close a client we stopped broadcasting to, so it reconnects and refetches.

        If the client is still stalled this times out, but Starlette has already
        marked the socket closed: its next ping then errors out of the endpoint
        loop, which drops the connection.
        """
        try:
            await asyncio.wait_for(connection.close(code=1011), timeout=CLOSE_TIMEOUT_SECONDS)
        except Exception as e:
            logger.debug("Failed to close WebSocket client: %r", e)

    async def send_personal(self, websocket: WebSocket, event_type: str, data: Any) -> None:
        """Send an event to a specific client."""
        message = dump_ws_event(event_type, data)
        try:
            await self.send_text(websocket, message)
        except Exception as e:
            logger.debug("Failed to send to client: %s", e)


# Global instance
ws_manager = WebSocketManager()

# Strong references to fire-and-forget tasks. The event loop only keeps weak
# references, so an unreferenced task can be garbage-collected mid-flight,
# silently dropping a WebSocket update, Apprise alert or push notification.
_background_tasks: set[asyncio.Task] = set()


def _background_task_done(task: asyncio.Task) -> None:
    _background_tasks.discard(task)
    if task.cancelled():
        return
    exc = task.exception()  # retrieving it also stops asyncio's "never retrieved" warning
    if exc is not None:
        logger.error(
            "Background task %s failed",
            task.get_name(),
            exc_info=(type(exc), exc, exc.__traceback__),
        )


def spawn_background(coro) -> asyncio.Task:
    """create_task() that keeps the task alive until it finishes and logs a failure."""
    name = getattr(coro, "__qualname__", None)
    task = asyncio.create_task(coro)
    if name and isinstance(task, asyncio.Task):
        task.set_name(name)
    _background_tasks.add(task)
    task.add_done_callback(_background_task_done)
    return task


def broadcast_event(event_type: str, data: dict, *, realtime: bool = True) -> None:
    """Schedule a broadcast without blocking.

    Convenience function that creates an asyncio task to broadcast
    an event to all connected WebSocket clients and forward to fanout modules.

    Args:
        event_type: Event type string (e.g. "message", "raw_packet")
        data: Event payload dict
        realtime: If False, skip fanout dispatch (used for historical decryption)
    """
    spawn_background(ws_manager.broadcast(event_type, data))

    if realtime:
        from app.fanout.manager import fanout_manager

        if event_type == "message":
            spawn_background(fanout_manager.broadcast_message(data))

            from app.push.manager import push_manager

            spawn_background(push_manager.dispatch_message(data))

            from app.routers.link_preview import prepare_link_preview

            spawn_background(prepare_link_preview(data))
        elif event_type == "raw_packet":
            spawn_background(fanout_manager.broadcast_raw(data))
        elif event_type == "contact":
            spawn_background(fanout_manager.broadcast_contact(data))


def broadcast_read_state(
    state_key: str | None,
    last_read_at: int,
    unread_from_id: int | None = None,
    unread_count: int = 0,
) -> None:
    """Tell every open tab that a conversation (or, with None, everything) was
    read, so unread badges in other browsers clear without a reload. With
    unread_from_id, it was instead marked unread from that message onwards.

    Clients apply it locally and do not refetch: a refetch re-marks the
    reader's open conversation, which would broadcast again.
    """
    payload: dict = {"state_key": state_key, "last_read_at": last_read_at}
    if unread_from_id is not None:
        payload["unread_from_id"] = unread_from_id
        payload["unread_count"] = unread_count
    spawn_background(ws_manager.broadcast("read_state", payload))


def broadcast_error(message: str, details: str | None = None) -> None:
    """Broadcast an error notification to all connected clients.

    This appears as a toast notification in the frontend.
    """
    data = {"message": message}
    if details:
        data["details"] = details
    spawn_background(ws_manager.broadcast("error", data))


def broadcast_success(message: str, details: str | None = None) -> None:
    """Broadcast a success notification to all connected clients.

    This appears as a toast notification in the frontend.
    """
    data = {"message": message}
    if details:
        data["details"] = details
    spawn_background(ws_manager.broadcast("success", data))


def broadcast_health(radio_connected: bool, connection_info: str | None = None) -> None:
    """Broadcast health status change to all connected clients."""

    async def _broadcast():
        from app.routers.health import build_health_data

        data = await build_health_data(radio_connected, connection_info)
        await ws_manager.broadcast("health", data)

    spawn_background(_broadcast())
