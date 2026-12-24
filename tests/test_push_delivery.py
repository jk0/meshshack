"""Web Push while the internet or a push service is down, and the Test button."""

import asyncio
from unittest.mock import AsyncMock, patch

import pytest
import requests
from fastapi import HTTPException
from pywebpush import WebPushException

from app.push.manager import PushManager
from app.repository.push_subscriptions import PushSubscriptionRepository
from app.routers.push import test_push as send_test_push

OFFLINE = requests.exceptions.ConnectionError("no route")


def _refused(status: int) -> WebPushException:
    response = requests.Response()
    response.status_code = status
    return WebPushException("refused", response=response)


async def _device() -> str:
    sub = await PushSubscriptionRepository.create(
        endpoint="https://push.example/1", p256dh="k", auth="a", label="Phone"
    )
    return sub["id"]


async def _notify(outcomes: list, times: int = 1) -> AsyncMock:
    """Send notifications, with no real waits, until every retry has ended."""
    send = AsyncMock(side_effect=outcomes)
    tasks: list[asyncio.Task] = []
    with (
        patch("app.push.manager.send_push", new=send),
        patch("app.push.manager.get_vapid_private_key", return_value="key"),
        patch("app.push.manager.RETRY_DELAYS_SECONDS", (0, 0, 0)),
        patch(
            "app.push.manager.spawn_background",
            side_effect=lambda coro: tasks.append(asyncio.create_task(coro)),
        ),
    ):
        for _ in range(times):
            await PushManager().send_notice("Title", "Body")
        await asyncio.gather(*tasks)
    return send


@pytest.mark.asyncio
async def test_a_long_outage_does_not_remove_the_device(test_db):
    device = await _device()
    await _notify([OFFLINE] * 80, times=20)
    sub = await PushSubscriptionRepository.get(device)
    assert sub is not None and sub["failure_count"] == 20

    await _notify([201])
    sub = await PushSubscriptionRepository.get(device)
    assert sub is not None and sub["failure_count"] == 0


@pytest.mark.asyncio
@pytest.mark.parametrize("problem", [OFFLINE, TimeoutError(), _refused(503), _refused(429)])
async def test_a_send_that_may_work_later_is_tried_again(test_db, problem):
    device = await _device()
    send = await _notify([problem, problem, 201])
    assert send.await_count == 3
    sub = await PushSubscriptionRepository.get(device)
    assert sub is not None and sub["failure_count"] == 0 and sub["last_success_at"]


@pytest.mark.asyncio
async def test_a_refused_send_is_not_tried_again(test_db):
    device = await _device()
    send = await _notify([_refused(403)])
    assert send.await_count == 1
    sub = await PushSubscriptionRepository.get(device)
    assert sub is not None and sub["failure_count"] == 1


@pytest.mark.asyncio
async def test_a_device_found_gone_on_a_retry_is_removed(test_db):
    device = await _device()
    await _notify([OFFLINE, _refused(410)])
    assert await PushSubscriptionRepository.get(device) is None


@pytest.mark.asyncio
@pytest.mark.parametrize(("status", "code", "kept"), [(410, 410, False), (403, 422, True)])
async def test_the_test_button_removes_only_a_device_that_is_gone(test_db, status, code, kept):
    device = await _device()
    with (
        patch("app.routers.push.send_push", new=AsyncMock(side_effect=_refused(status))),
        patch("app.routers.push.get_vapid_private_key", return_value="key"),
        pytest.raises(HTTPException) as exc,
    ):
        await send_test_push(device)
    assert exc.value.status_code == code
    assert (await PushSubscriptionRepository.get(device) is not None) == kept
