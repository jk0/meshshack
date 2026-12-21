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


@pytest.mark.asyncio
async def test_meshcore_one_votes_count(test_db, client):
    from app.services.message_reactions import meshcore_one_hash, meshcore_one_untimed_hash

    assert meshcore_one_hash("Hello", 1704067200) == "b45pc4ek"
    assert meshcore_one_untimed_hash("hello") == "skqbfac5"

    body = "📊 Lunch?"
    digest = meshcore_one_hash(body, 200)
    await _message(f"Al: 👍@[Me]\n{digest}", 199, sender_name="Al")  # the mesh delivered it first
    poll = await _message(f"Me: {body}", 200, sender_name="Me", outgoing=True)
    await _message(f"Bo: 👍@[Other]\n{digest}", 201, sender_name="Bo")
    await _message(f"Cy: 🦎@[Me]\n{digest}", 202, sender_name="Cy")
    await _message("Di: ❤@[Me]\n" + digest.upper(), 203, sender_name="Di")

    response = await client.get(f"/api/messages/{poll}/reactions", params={"target": "0000"})
    assert response.json() == [
        {"voter": "n:Al", "outgoing": False, "index": 0},
        {"voter": "n:Di", "outgoing": False, "index": 1},
    ]

    room_key, sender_key = "ab" * 32, "cd" * 32
    room = await _message(
        "hello",
        300,
        msg_type="PRIV",
        conversation_key=room_key,
        txt_type=2,
        sender_key=sender_key,
        sender_name="Al",
    )
    room_digest = meshcore_one_untimed_hash("hello")
    await _message(
        f"@[{sender_key[:8]}]👍\n{room_digest}",
        301,
        msg_type="PRIV",
        conversation_key=room_key,
        sender_key="ee" * 32,
        sender_name="Bo",
    )
    # A direct-message reaction has no sender, so it is not a vote on the room post.
    await _message(
        f"👍\n{room_digest}",
        302,
        msg_type="PRIV",
        conversation_key=room_key,
        sender_name="Cy",
    )
    votes = await MessageRepository.get_reactions(await MessageRepository.get_by_id(room), "0000")
    assert [vote.model_dump() for vote in votes] == [
        {"voter": "n:" + "ee" * 32, "outgoing": False, "index": 0}
    ]

    # Own posts in a room are stored like direct messages, without a sender key.
    mine = await _message(
        "hello", 303, msg_type="PRIV", conversation_key=room_key, sender_name=None, outgoing=True
    )
    post = await MessageRepository.get_by_id(mine)
    assert len(await MessageRepository.get_reactions(post, "0000", sender_key)) == 1
    assert await MessageRepository.get_reactions(post, "0000", "12" * 32) == []

    direct = await _message("ping", 400, msg_type="PRIV", conversation_key="ff" * 32)
    direct_digest = meshcore_one_hash("ping", 400)
    await _message(
        f"👍\n{direct_digest}",
        401,
        msg_type="PRIV",
        conversation_key="ff" * 32,
        sender_key="11" * 32,
    )
    votes = await MessageRepository.get_reactions(await MessageRepository.get_by_id(direct), "0000")
    assert [vote.model_dump() for vote in votes] == [
        {"voter": "n:" + "11" * 32, "outgoing": False, "index": 0}
    ]
