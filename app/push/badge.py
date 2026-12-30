"""The number on the app's icon: unread messages that can notify."""

from app.models import CONTACT_TYPE_REPEATER, CONTACT_TYPE_ROOM
from app.repository import AppSettingsRepository, ContactRepository
from app.services.read_state import get_current_unreads


async def get_badge_count() -> int:
    """Same rule as `getAppBadgeCount` in the frontend (utils/appBadge.ts); keep
    the two in step. Conversations with push on count every unread message. With
    "Notify me of mentions and DMs" on, so do DMs from people, and any other
    conversation that mentions this radio counts as one."""
    settings = await AppSettingsRepository.get()
    pushed = set(await AppSettingsRepository.get_push_conversations())
    unreads = await get_current_unreads(settings)
    total = 0
    for state_key, count in unreads["counts"].items():
        if state_key in pushed:
            total += count
        elif settings.push_mentions:
            contact_type = None
            is_dm = state_key.startswith("contact-")
            if is_dm:
                contact = await ContactRepository.get_by_key(state_key.removeprefix("contact-"))
                contact_type = contact.type if contact else None
            if contact_type == CONTACT_TYPE_REPEATER:
                continue
            if is_dm and contact_type != CONTACT_TYPE_ROOM:
                total += count
            elif unreads["mentions"].get(state_key):
                total += 1
    return total
