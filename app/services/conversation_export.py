"""Export one conversation as Markdown or CSV."""

import csv
import io
import re
from collections.abc import AsyncIterator
from datetime import UTC, datetime, tzinfo
from typing import Literal

from app.models import Message
from app.repository import MessageRepository

ExportFormat = Literal["markdown", "csv"]
PAGE_SIZE = 1000
CSV_COLUMNS = ("id", "time", "sender", "text", "direction", "hops", "heard_echoes")


def _sender_and_text(
    msg: Message, contact_name: str | None, self_name: str | None
) -> tuple[str, str]:
    if msg.type == "CHAN":
        # Channel text is stored as "sender: text", ours included.
        sender, sep, rest = msg.text.partition(": ")
        if sep and sender and len(sender) <= 64:
            return sender, rest
        return ("me" if msg.outgoing else "?"), msg.text
    if msg.outgoing:
        return self_name or "me", msg.text
    # Room-server posts carry the poster's name; plain DMs come from the contact.
    return msg.sender_name or contact_name or msg.conversation_key[:12], msg.text


def _hops(msg: Message) -> int | None:
    """Fewest hops any copy of an incoming message took (legacy paths: 1-byte hops)."""
    if msg.outgoing or not msg.paths:
        return None
    return min(p.path_len if p.path_len is not None else len(p.path) // 2 for p in msg.paths)


async def _messages(
    msg_type: str,
    conversation_key: str,
    blocked_keys: list[str] | None,
    blocked_names: list[str] | None,
) -> AsyncIterator[Message]:
    """Every message in the conversation, oldest first, a page at a time."""
    after: int | None = None
    after_id: int | None = None
    while True:
        page = await MessageRepository.get_all(
            limit=PAGE_SIZE,
            msg_type=msg_type,
            conversation_key=conversation_key,
            after=after if after is not None else -1,
            after_id=after_id if after_id is not None else 0,
            blocked_keys=blocked_keys,
            blocked_names=blocked_names,
        )
        for msg in page:
            yield msg
        if len(page) < PAGE_SIZE:
            return
        after, after_id = page[-1].received_at, page[-1].id


def _when(ts: int, tz: tzinfo) -> str:
    return datetime.fromtimestamp(ts, tz).strftime("%Y-%m-%d %H:%M:%S")


# What a spreadsheet takes for a formula. "@[name]" is a mention, not one.
_FORMULA_START = re.compile(r"[=+\-\t\r]|@(?!\[)")


def _cell(text: str) -> str:
    """Text from the mesh as a CSV cell: a leading ' keeps a spreadsheet from running it."""
    return f"'{text}" if _FORMULA_START.match(text) else text


async def export_conversation(
    *,
    fmt: ExportFormat,
    msg_type: str,
    conversation_key: str,
    title: str,
    contact_name: str | None,
    self_name: str | None,
    tz: tzinfo = UTC,
    blocked_keys: list[str] | None = None,
    blocked_names: list[str] | None = None,
) -> AsyncIterator[str]:
    """Yield the export in chunks, so a long history never sits in memory."""
    tz_label = getattr(tz, "key", None) or "UTC"
    messages = _messages(msg_type, conversation_key, blocked_keys, blocked_names)

    if fmt == "csv":
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(CSV_COLUMNS)
        async for msg in messages:
            sender, text = _sender_and_text(msg, contact_name, self_name)
            writer.writerow(
                (
                    msg.id,
                    datetime.fromtimestamp(msg.received_at, tz).isoformat(),
                    _cell(sender),
                    _cell(text),
                    "out" if msg.outgoing else "in",
                    "" if (hops := _hops(msg)) is None else hops,
                    msg.acked,
                )
            )
            if buffer.tell() > 64_000:
                yield buffer.getvalue()
                buffer.seek(0)
                buffer.truncate()
        yield buffer.getvalue()
        return

    yield f"# {title}\n\nExported from MeshShack. Times are {tz_label}.\n"
    day = None
    async for msg in messages:
        stamp = _when(msg.received_at, tz)
        if stamp[:10] != day:
            day = stamp[:10]
            yield f"\n## {day}\n\n"
        sender, text = _sender_and_text(msg, contact_name, self_name)
        # Line breaks inside a message stay inside its list item.
        body = text.replace("\r\n", "\n").replace("\n", "  \n  ")
        yield f"- **{stamp[11:16]}** {_md_escape(sender)}: {body}\n"


def _md_escape(text: str) -> str:
    for ch in ("\\", "*", "_", "`", "[", "]"):
        text = text.replace(ch, f"\\{ch}")
    return text
