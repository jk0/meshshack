"""Whether a message is from someone the user blocked, or a reaction to them, for the notifications that
leave MeshShack. Blocked messages are stored and only hidden when read, so each
way of announcing one has to check."""

import logging
from typing import Any

from app.repository import AppSettingsRepository, ContactRepository
from app.services.message_reactions import reaction_target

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
    if name and name in settings.blocked_names:
        return True
    if not settings.blocked_keys and not settings.blocked_names:
        return False
    target = reaction_target(data.get("text"), name)
    if target is None:
        return False
    if target in settings.blocked_names:
        return True
    try:
        contacts = await ContactRepository.get_by_name(target)
    except Exception:
        logger.debug("Could not look up who a reaction is for", exc_info=True)
        return False
    return any(contact.public_key.lower() in settings.blocked_keys for contact in contacts)
