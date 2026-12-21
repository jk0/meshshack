"""Whether a message is from someone the user blocked, for the notifications that
leave RemoteTerm. Blocked messages are stored and only hidden when read, so each
way of announcing one has to check."""

import logging
from typing import Any

from app.repository import AppSettingsRepository

logger = logging.getLogger(__name__)


async def is_blocked(data: dict[str, Any]) -> bool:
    """Same rule as the message list and the browser (isMessageBlocked)."""
    if data.get("outgoing"):
        return False
    try:
        settings = await AppSettingsRepository.get()
    except Exception:
        logger.debug("Could not read the block list", exc_info=True)
        return False
    key = data.get("conversation_key") if data.get("type") == "PRIV" else data.get("sender_key")
    if key and key.lower() in settings.blocked_keys:
        return True
    name = data.get("sender_name")
    return bool(name) and name in settings.blocked_names
