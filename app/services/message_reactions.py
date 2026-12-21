"""MeshCore One reaction hashes and the votes they count as on a poll.

The hash matches MeshCore One: SHA-256 of the message text plus its sender
timestamp as a 4-byte little-endian unix time, then the first 5 bytes as
Crockford Base32. A room post has no sender clock, so the hash is SHA-256 of
the byte 0x01 plus the post text.
"""

import hashlib
import re

_CROCKFORD = "0123456789abcdefghjkmnpqrstvwxyz"
# The six emoji a poll offers, in meshcore-open's table order.
_POLL_EMOJI = {"👍": 0, "❤️": 1, "❤": 1, "😂": 2, "🎉": 3, "👏": 4, "🔥": 5}
_HEAD = re.compile(r"^(?:([^@\[\]]+)(?:@\[([^\]]+)\])?|@\[([^\]]+)\](.+))$")


def _crockford(digest: bytes) -> str:
    bits = int.from_bytes(digest[:5], "big")
    return "".join(_CROCKFORD[(bits >> shift) & 0x1F] for shift in range(35, -1, -5))


def normalize_crockford(value: str) -> str | None:
    """Canonical 8-character form, or None. I, L and O fold to 1 and 0."""
    chars = []
    for char in value.strip().lower():
        if char == "o":
            char = "0"
        elif char in ("i", "l"):
            char = "1"
        if char not in _CROCKFORD:
            return None
        chars.append(char)
    text = "".join(chars)
    return text if len(text) == 8 else None


def meshcore_one_hash(text: str, timestamp: int) -> str:
    data = text.encode() + (timestamp & 0xFFFFFFFF).to_bytes(4, "little")
    return _crockford(hashlib.sha256(data).digest())


def meshcore_one_untimed_hash(text: str) -> str:
    return _crockford(hashlib.sha256(b"\x01" + text.encode()).digest())


def parse_poll_vote(text: str) -> tuple[int, str, str | None] | None:
    """A MeshCore One reaction that votes in a poll: emoji index, hash, sender.

    ``sender`` is the target's name, or a room post's pubkey prefix. None for
    a direct-message reaction.
    """
    lines = text.strip().split("\n")
    if len(lines) != 2:
        return None
    digest = normalize_crockford(lines[1])
    head = _HEAD.fullmatch(lines[0].strip())
    if digest is None or head is None:
        return None
    emoji = (head.group(1) or head.group(4) or "").strip()
    index = _POLL_EMOJI.get(emoji)
    if index is None:
        return None
    return index, digest, head.group(2) or head.group(3)
