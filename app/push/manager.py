"""Web Push dispatch manager.

Checks the global push-enabled conversation list (stored in app_settings)
and sends push notifications to ALL registered devices when a matching
incoming message arrives.
"""

import asyncio
import json
import logging
import time
from dataclasses import dataclass

from pywebpush import WebPushException
from requests.exceptions import RequestException

from app.push.badge import get_badge_count
from app.push.send import send_push
from app.push.vapid import get_vapid_claims, get_vapid_private_key
from app.repository.channels import ChannelRepository
from app.repository.push_subscriptions import PushSubscriptionRepository
from app.repository.settings import AppSettingsRepository
from app.services.block_list import is_blocked
from app.services.quiet_hours import QuietDigest, holds_message, message_kind, quiet_now
from app.websocket import spawn_background, ws_manager

logger = logging.getLogger(__name__)

_SEND_TIMEOUT = 15  # seconds per push send
# Waits before each new try when the push service or the internet is down.
RETRY_DELAYS_SECONDS = (10, 60, 300)
# Push services refuse a message over about 4 KB.
MAX_NOTICE_CHARS = 900


def _state_key_for_message(data: dict) -> str:
    """Derive the conversation state key from a message event payload."""
    msg_type = data.get("type", "")
    conversation_key = data.get("conversation_key", "")
    if msg_type == "PRIV":
        return f"contact-{conversation_key}"
    return f"channel-{conversation_key}"


async def _is_pushed_mention(data: dict) -> bool:
    """With "Notify me of mentions and DMs" on: a mention of this radio in any
    channel or room, or any direct message from a person (not a repeater)."""
    try:
        settings = await AppSettingsRepository.get()
    except Exception:
        logger.debug("Push dispatch: failed to load settings", exc_info=True)
        return False
    return settings.push_mentions and await message_kind(data, settings) is not None


def is_room_post(data: dict) -> bool:
    """A room server post: stored under the room, written by someone else."""
    sender_key = (data.get("sender_key") or "").lower()
    conversation_key = (data.get("conversation_key") or "").lower()
    return (
        data.get("type") == "PRIV"
        and bool(sender_key)
        and not conversation_key.startswith(sender_key)
        and not sender_key.startswith(conversation_key)
    )


def _build_payload(data: dict, room_name: str | None = None) -> str:
    """Build the push notification JSON payload from a message event."""
    msg_type = data.get("type", "")
    text = data.get("text", "")
    sender_name = data.get("sender_name") or ""
    channel_name = data.get("channel_name") or ""

    if is_room_post(data):
        title = room_name or "Room post"
        body = f"{sender_name}: {text}" if sender_name else text
    elif msg_type == "PRIV":
        title = f"Message from {sender_name}" if sender_name else "New direct message"
        body = text
    else:
        title = channel_name if channel_name else "Channel message"
        body = text

    conversation_key = data.get("conversation_key", "")
    state_key = _state_key_for_message(data)
    if msg_type == "PRIV":
        url_hash = f"#contact/{conversation_key}"
    else:
        url_hash = f"#channel/{conversation_key}"

    return json.dumps(
        {
            "title": title,
            "body": body,
            # Tag per message: a notification that replaces one with the same
            # tag arrives silently (Safari has no renotify), so a second
            # message in a conversation showed no banner. The OS groups them.
            "tag": f"meshcore-{state_key}-{data.get('id', '')}",
            "url_hash": url_hash,
            # Lets the notification offer a reply to this message.
            "message_id": data.get("id"),
            # Lets the app take the notification down once this has been read.
            "received_at": data.get("received_at"),
        }
    )


async def _with_badge(payload: str) -> str:
    """Add the number for the app's icon, which iOS shows only when told."""
    try:
        count = await get_badge_count()
    except Exception:
        logger.debug("Push dispatch: failed to count unread messages", exc_info=True)
        return payload  # the icon keeps the number it has
    info = json.loads(payload)
    # A mention in a muted channel notifies, but is not in the unread counts.
    if info.get("url_hash", "").startswith(("#channel/", "#contact/")):
        count = max(count, 1)
    return json.dumps({**info, "badge_count": count})


def _subscription_info(sub: dict) -> dict:
    """Build the subscription_info dict that pywebpush expects."""
    return {
        "endpoint": sub["endpoint"],
        "keys": {
            "p256dh": sub["p256dh"],
            "auth": sub["auth"],
        },
    }


@dataclass
class _SendResult:
    sub_id: str
    success: bool = False
    expired: bool = False
    temporary: bool = False  # worth another try


# A conversation with push turned on notifies at most once per this many
# seconds; messages in between are held and summed up in one notification
# when it ends. Mentions and DMs ("Notify me of mentions and DMs") notify
# right away, up to URGENT_PER_COOLDOWN per conversation in that time, so a
# flood is summed up too.
CONVERSATION_COOLDOWN_SECONDS = 60
URGENT_PER_COOLDOWN = 5


@dataclass
class _Held:
    count: int = 0
    title: str = ""
    url_hash: str = ""
    received_at: int | None = None
    task: asyncio.Task | None = None


class PushManager:
    def __init__(self) -> None:
        self._last_sent: dict[str, float] = {}
        self._urgent_sent: dict[str, list[float]] = {}
        self._held: dict[str, _Held] = {}
        self._quiet = QuietDigest(self._deliver_quiet_summary, bucket="push")

    def _hold(self, state_key: str, payload: str, now: float, *, urgent: bool = False) -> bool:
        """True when this message waits for the conversation's cooldown to end."""
        if urgent:
            recent = [
                t
                for t in self._urgent_sent.get(state_key, [])
                if now - t < CONVERSATION_COOLDOWN_SECONDS
            ]
            if len(recent) < URGENT_PER_COOLDOWN:
                recent.append(now)
                self._urgent_sent[state_key] = recent
                self._last_sent[state_key] = now
                return False
            self._urgent_sent[state_key] = recent
            last = recent[0]
        else:
            last = self._last_sent.get(state_key)
            if last is None or now - last >= CONVERSATION_COOLDOWN_SECONDS:
                self._last_sent[state_key] = now
                return False
        held = self._held.setdefault(state_key, _Held())
        held.count += 1
        info = json.loads(payload)
        held.title, held.url_hash = info.get("title", ""), info.get("url_hash", "")
        held.received_at = info.get("received_at")
        if held.task is None:
            delay = CONVERSATION_COOLDOWN_SECONDS - (now - last)
            held.task = asyncio.create_task(self._flush_after(state_key, delay))
        return True

    async def _flush_after(self, state_key: str, delay: float) -> None:
        await asyncio.sleep(delay)
        held = self._held.pop(state_key, None)
        if held is None or held.count == 0:
            return
        self._last_sent[state_key] = asyncio.get_running_loop().time()
        noun = "message" if held.count == 1 else "messages"
        await self._deliver(
            json.dumps(
                {
                    "title": held.title,
                    "body": f"{held.count} more new {noun}",
                    "tag": f"meshcore-{state_key}-held-{int(self._last_sent[state_key])}",
                    "url_hash": held.url_hash,
                    "received_at": held.received_at,
                }
            )
        )

    async def dispatch_message(self, data: dict) -> None:
        """Send push notifications for a message event to all devices."""
        # Don't notify for messages the operator just sent themselves
        if data.get("outgoing"):
            return

        if await is_blocked(data):
            return

        # Check the global conversation list
        state_key = _state_key_for_message(data)
        try:
            push_conversations = await AppSettingsRepository.get_push_conversations()
        except Exception:
            logger.debug("Push dispatch: failed to load push_conversations", exc_info=True)
            return

        wanted = state_key in push_conversations
        if wanted and data.get("type") == "CHAN" and data.get("conversation_key"):
            # Muted channels push only mentions
            try:
                ch = await ChannelRepository.get_by_key(data["conversation_key"])
                if ch and ch.muted:
                    wanted = False
            except Exception:
                logger.debug("Push dispatch: failed to check channel mute state", exc_info=True)
        # Outside the push list (or muted), a channel message that mentions this
        # radio still gets through when mention push is on.
        urgent = await _is_pushed_mention(data)
        if not wanted and not urgent:
            return
        if ws_manager.is_viewed(state_key):
            return  # someone is reading it as it arrives

        room_name = None
        if is_room_post(data):
            try:
                from app.repository import ContactRepository

                room = await ContactRepository.get_by_key(data.get("conversation_key") or "")
                room_name = room.name if room else None
            except Exception:
                logger.debug("Push dispatch: failed to look up room name", exc_info=True)
        if await holds_message(data):
            await self._quiet.add_message(
                {**data, "sender_name": room_name or data.get("sender_name")}
            )
            return
        payload = _build_payload(data, room_name)
        if self._hold(state_key, payload, asyncio.get_running_loop().time(), urgent=urgent):
            return
        await self._deliver(payload)

    async def restore_quiet(self) -> None:
        """Send a summary left over from before the last restart, once quiet hours have ended."""
        await self._quiet.restore()

    async def _deliver_quiet_summary(self, text: str) -> None:
        await self.send_notice("While it was quiet", text)

    async def send_alert(self, title: str, body: str, *, urgent: bool) -> None:
        """Send an area alert. One that can wait is held during quiet hours."""
        if not urgent and await quiet_now():
            await self._quiet.add_alert(body)
            return
        await self.send_notice(title, body)

    async def send_notice(self, title: str, body: str, *, url_hash: str = "") -> None:
        """Send a notification that is not about one message."""
        if len(body) > MAX_NOTICE_CHARS:
            body = f"{body[: MAX_NOTICE_CHARS - 1].rstrip()}…"
        payload = {
            "title": title,
            "body": body,
            "tag": f"meshcore-notice-{time.time_ns()}",
            "url_hash": url_hash,
        }
        await self._deliver(json.dumps(payload))

    async def _deliver(self, payload: str) -> None:
        """Send one notification payload to every subscribed device."""
        try:
            subs = await PushSubscriptionRepository.get_all()
        except Exception:
            logger.debug("Push dispatch: failed to load subscriptions", exc_info=True)
            return

        if not subs:
            return

        vapid_key = get_vapid_private_key()
        if not vapid_key:
            logger.debug("Push dispatch: no VAPID key configured, skipping")
            return

        payload = await _with_badge(payload)
        results = await asyncio.gather(
            *(self._send_one(sub, payload, vapid_key) for sub in subs),
            return_exceptions=True,
        )

        for sub, r in zip(subs, results, strict=True):
            if isinstance(r, _SendResult) and r.temporary:
                spawn_background(self._retry(sub["id"], payload, vapid_key))
        await self._record([r for r in results if isinstance(r, _SendResult) and not r.temporary])

    async def _retry(self, sub_id: str, payload: str, vapid_key: str) -> None:
        """Try one device again after a send that may work later. It counts as
        failed only when the last try fails too."""
        result = _SendResult(sub_id=sub_id)
        for delay in RETRY_DELAYS_SECONDS:
            await asyncio.sleep(delay)
            sub = await PushSubscriptionRepository.get(sub_id)
            if sub is None:
                return  # unsubscribed meanwhile
            result = await self._send_one(sub, payload, vapid_key)
            if not result.temporary:
                break
        await self._record([result])

    async def _record(self, results: list[_SendResult]) -> None:
        """Store all delivery outcomes in one transaction."""
        success_ids: list[str] = []
        failure_ids: list[str] = []
        remove_ids: list[str] = []
        for r in results:
            if r.expired:
                remove_ids.append(r.sub_id)
            elif r.success:
                success_ids.append(r.sub_id)
            else:
                failure_ids.append(r.sub_id)
        if success_ids or failure_ids or remove_ids:
            try:
                await PushSubscriptionRepository.batch_record_outcomes(
                    success_ids, failure_ids, remove_ids
                )
            except Exception:
                logger.debug("Push dispatch: failed to record outcomes", exc_info=True)

    async def _send_one(self, sub: dict, payload: str, vapid_key: str) -> _SendResult:
        sub_id = sub["id"]
        result = _SendResult(sub_id=sub_id)
        try:
            async with asyncio.timeout(_SEND_TIMEOUT):
                await send_push(
                    subscription_info=_subscription_info(sub),
                    payload=payload,
                    vapid_private_key=vapid_key,
                    vapid_claims=get_vapid_claims(),
                )
            result.success = True
        except WebPushException as e:
            # Not `if e.response`: a requests.Response is false for any error status.
            status_code = getattr(e.response, "status_code", 0)
            if status_code in (404, 410):
                logger.info("Push subscription expired (HTTP %d), removing %s", status_code, sub_id)
                result.expired = True
            else:
                logger.warning("Push send failed for %s: %s", sub_id, e)
                result.temporary = status_code == 429 or status_code >= 500
        except (TimeoutError, RequestException) as e:
            logger.warning("Push service not reached for %s: %s", sub_id, e or "timed out")
            result.temporary = True
        except Exception as e:
            # Such as a MESHCORE_VAPID_SUBJECT that cannot be signed.
            logger.warning("Push send error for %s: %s", sub_id, e)
        return result


push_manager = PushManager()
