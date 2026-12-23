"""GET /api/messages/export: a conversation's whole history as Markdown or CSV."""

import csv
import io

import pytest
from fastapi import HTTPException

from app.models import ContactUpsert
from app.repository import ChannelRepository, ContactRepository, MessageRepository
from app.routers.messages import export_messages
from app.services import conversation_export

CHAN = "AB" * 16
DM = "cd" * 32


async def _body(response) -> str:
    return "".join([chunk async for chunk in response.body_iterator])


async def _seed_channel():
    await ChannelRepository.upsert(key=CHAN, name="#local net")
    rows = [
        ("Al: good *morning*", 1_700_000_000, False),
        ("Me: hi Al", 1_700_000_060, True),
        ("Bo: line one\nline two", 1_700_090_000, False),
    ]
    for text, at, outgoing in rows:
        await MessageRepository.create(
            msg_type="CHAN",
            text=text,
            conversation_key=CHAN,
            sender_timestamp=at,
            received_at=at,
            outgoing=outgoing,
            path="aabb" if not outgoing else None,
            path_len=2 if not outgoing else None,
        )


@pytest.mark.asyncio
async def test_channel_markdown(test_db):
    await _seed_channel()

    response = await export_messages(
        type="CHAN", conversation_key=CHAN, format="markdown", tz="America/Chicago"
    )
    text = await _body(response)

    assert response.headers["content-disposition"].startswith(
        'attachment; filename="meshshack-local-net-'
    )
    assert text.startswith("# #local net\n\nExported from MeshShack. Times are America/Chicago.")
    assert "## 2023-11-14\n\n- **16:13** Al: good *morning*" in text
    assert "- **16:14** Me: hi Al" in text
    assert "## 2023-11-15" in text
    assert "Bo: line one  \n  line two" in text


@pytest.mark.asyncio
async def test_channel_csv(test_db):
    await _seed_channel()

    rows = list(
        csv.reader(
            io.StringIO(
                await _body(
                    await export_messages(type="CHAN", conversation_key=CHAN, format="csv", tz=None)
                )
            )
        )
    )

    assert rows[0] == list(conversation_export.CSV_COLUMNS)
    assert rows[1][2:] == ["Al", "good *morning*", "in", "2", "0"]
    assert rows[1][1] == "2023-11-14T22:13:20+00:00"
    assert rows[2][2:5] == ["Me", "hi Al", "out"]
    assert rows[3][3] == "line one\nline two"


@pytest.mark.asyncio
async def test_dm_uses_contact_and_radio_names(test_db, monkeypatch):
    monkeypatch.setattr("app.routers.messages.current_radio_name", lambda: "Base")
    await ContactRepository.upsert(ContactUpsert(public_key=DM, name="Al", type=1))
    for text, at, outgoing in [("ping", 1000, False), ("pong", 1001, True)]:
        await MessageRepository.create(
            msg_type="PRIV",
            text=text,
            conversation_key=DM,
            sender_timestamp=at,
            received_at=at,
            outgoing=outgoing,
        )

    text = await _body(
        await export_messages(type="PRIV", conversation_key=DM.upper(), format="markdown", tz=None)
    )

    assert "Al: ping" in text and "Base: pong" in text


@pytest.mark.asyncio
async def test_pages_through_long_histories(test_db, monkeypatch):
    monkeypatch.setattr(conversation_export, "PAGE_SIZE", 2)
    await ChannelRepository.upsert(key=CHAN, name="#busy")
    for i in range(5):
        await MessageRepository.create(
            msg_type="CHAN",
            text=f"Al: {i}",
            conversation_key=CHAN,
            sender_timestamp=1000 + i,
            received_at=1000,  # same second: the id breaks ties
        )

    csv_text = await _body(
        await export_messages(type="CHAN", conversation_key=CHAN, format="csv", tz=None)
    )

    assert [row[3] for row in csv.reader(io.StringIO(csv_text))][1:] == ["0", "1", "2", "3", "4"]


@pytest.mark.asyncio
async def test_errors(test_db):
    with pytest.raises(HTTPException) as exc:
        await export_messages(type="CHAN", conversation_key=CHAN, format="csv", tz=None)
    assert exc.value.status_code == 404
    await ChannelRepository.upsert(key=CHAN, name="#x")
    with pytest.raises(HTTPException) as exc:
        await export_messages(type="CHAN", conversation_key=CHAN, format="csv", tz="Mars/Base")
    assert exc.value.status_code == 422


@pytest.mark.asyncio
async def test_csv_text_is_never_a_spreadsheet_formula(test_db):
    """Anyone in radio range writes these cells; a spreadsheet must not run them."""
    await ChannelRepository.upsert(key=CHAN, name="#x")
    texts = ['=HYPERLINK("http://x")', "+1", "@SUM(A1)", "@[Al] hi", "plain"]
    for i, text in enumerate(texts):
        await MessageRepository.create(
            msg_type="CHAN",
            text=f"=Bo: {text}",
            conversation_key=CHAN,
            sender_timestamp=1000 + i,
            received_at=1000 + i,
            sender_name="=Bo",
        )

    body = await _body(
        await export_messages(type="CHAN", conversation_key=CHAN, format="csv", tz=None)
    )

    rows = list(csv.reader(io.StringIO(body)))[1:]
    assert {row[2] for row in rows} == {"'=Bo"}
    assert [row[3] for row in rows] == [
        '\'=HYPERLINK("http://x")',
        "'+1",
        "'@SUM(A1)",
        "@[Al] hi",
        "plain",
    ]
