"""Own messages deleted a short while ago.

Repeaters can still be forwarding a message when the user deletes it. With its
row and raw packet gone, the next copy looks like a new message and would bring
it back, a channel message even as one received from yourself.
"""

import time

from app.models import Message
from app.repository import MessageRepository, RawPacketRepository

# Far longer than a flood lasts. In memory is enough: a restart that falls
# between a delete and its last repeat is not worth a table.
REMEMBER_SECONDS = 3600

_ContentKey = tuple[str, str, str, int | None]
_deleted: dict[_ContentKey, float] = {}


def remember_deleted(message: Message) -> None:
    """Call before deleting the row, so no copy slips in between."""
    now = time.monotonic()
    for key in [key for key, until in _deleted.items() if until <= now]:
        del _deleted[key]
    key = (message.type, message.conversation_key, message.text, message.sender_timestamp)
    _deleted[key] = now + REMEMBER_SECONDS


async def drop_if_deleted(
    *,
    packet_id: int | None,
    msg_type: str,
    conversation_key: str,
    text: str,
    sender_timestamp: int | None,
) -> bool:
    """True when this is a copy of a message the user deleted, which must not be
    stored. Its raw packet goes too, or decrypting old packets would find it."""
    until = _deleted.get((msg_type, conversation_key, text, sender_timestamp))
    if until is None or until <= time.monotonic():
        return False
    # The same text sent again within the same second: this copy belongs to that one.
    if await MessageRepository.get_by_content(
        msg_type=msg_type,
        conversation_key=conversation_key,
        text=text,
        sender_timestamp=sender_timestamp,
    ):
        return False
    if packet_id is not None:
        await RawPacketRepository.delete_undecrypted(packet_id)
    return True
