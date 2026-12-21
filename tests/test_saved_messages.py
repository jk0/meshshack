"""Saved messages, and the reactions counted as poll votes."""

from unittest.mock import patch

import pytest

from app.repository import MessageRepository

CHAN = "AB" * 16


async def _message(text: str, at: int, **extra) -> int:
    message_id = await MessageRepository.create(
        msg_type=extra.pop("msg_type", "CHAN"),
        text=text,
        conversation_key=extra.pop("conversation_key", CHAN),
        sender_timestamp=at,
        received_at=at,
        **extra,
    )
    assert message_id is not None
    return message_id


@pytest.mark.asyncio
async def test_save_list_and_unsave(test_db, client):
    first = await _message("Al: one", 100, sender_name="Al")
    second = await _message("Al: two", 101, sender_name="Al")

    with patch("app.routers.messages.broadcast_event") as broadcast:
        with patch("app.repository.saved_messages.time") as clock:
            clock.time.side_effect = [10, 11, 12]
            for message_id in (second, first, first):  # saving twice changes nothing
                response = await client.put(f"/api/messages/{message_id}/saved")
                assert response.json() == {"saved": True}
        assert broadcast.call_args.args == ("message_saved", {"message_id": first, "saved": True})

        saved = (await client.get("/api/messages/saved")).json()
        assert [m["id"] for m in saved] == [first, second]
        assert sorted((await client.get("/api/messages/saved/ids")).json()) == [first, second]

        await client.delete(f"/api/messages/{first}/saved")
        assert (await client.get("/api/messages/saved/ids")).json() == [second]
        assert (await client.put("/api/messages/9999/saved")).status_code == 404

    await MessageRepository.delete_by_id(second)
    assert (await client.get("/api/messages/saved/ids")).json() == []


@pytest.mark.asyncio
async def test_reactions_to_one_message(test_db, client):
    await _message("Al: r:0a1b:00", 99, sender_name="Al")  # before the poll
    poll = await _message("Me: 📊 Lunch?", 100, sender_name="Me", outgoing=True)
    await _message("Al: r:0a1b:01", 101, sender_name="Al")
    await _message("Me: r:0a1b:00", 102, sender_name="Me", outgoing=True)
    await _message("Bo: @[Me] r:0a1b:02", 103, sender_name="Bo")
    await _message("Bo: r:ffff:02", 104, sender_name="Bo")  # another message
    await _message("Bo: see r:0a1b:02 there", 105, sender_name="Bo")
    await _message("Cy: r:0a1b:01", 106, sender_name="Cy", conversation_key="CD" * 16)

    response = await client.get(f"/api/messages/{poll}/reactions", params={"target": "0a1b"})
    assert response.json() == [
        {"voter": "n:Al", "outgoing": False, "index": 1},
        {"voter": "me", "outgoing": True, "index": 0},
        {"voter": "n:Bo", "outgoing": False, "index": 2},
    ]
    bad = await client.get(f"/api/messages/{poll}/reactions", params={"target": "%"})
    assert bad.status_code == 422
