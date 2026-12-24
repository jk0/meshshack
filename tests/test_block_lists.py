"""Tests for blocked keys and blocked names feature."""

import time

import pytest

from app.repository import (
    AppSettingsRepository,
    ChannelRepository,
    ContactRepository,
    MessageRepository,
)
from app.routers.settings import (
    BlockKeyRequest,
    BlockNameRequest,
    toggle_blocked_key,
    toggle_blocked_name,
)


class TestBlockListRepository:
    @pytest.mark.asyncio
    async def test_toggle_blocked_key_adds_and_removes(self, test_db):
        result = await AppSettingsRepository.toggle_blocked_key("AABB" * 16)
        assert ("aabb" * 16) in result.blocked_keys

        result = await AppSettingsRepository.toggle_blocked_key("AABB" * 16)
        assert ("aabb" * 16) not in result.blocked_keys

    @pytest.mark.asyncio
    async def test_blocked_key_normalization(self, test_db):
        result = await AppSettingsRepository.toggle_blocked_key("AABBccDD" * 8)
        assert ("aabbccdd" * 8) in result.blocked_keys

    @pytest.mark.asyncio
    async def test_toggle_blocked_name_adds_and_removes(self, test_db):
        result = await AppSettingsRepository.toggle_blocked_name("BadUser")
        assert "BadUser" in result.blocked_names

        result = await AppSettingsRepository.toggle_blocked_name("BadUser")
        assert "BadUser" not in result.blocked_names


class TestBlockListRouterEndpoints:
    @pytest.mark.asyncio
    async def test_toggle_blocked_key_round_trip(self, test_db):
        key = "ff" * 32
        result = await toggle_blocked_key(BlockKeyRequest(key=key))
        assert key in result.blocked_keys

        result = await toggle_blocked_key(BlockKeyRequest(key=key))
        assert key not in result.blocked_keys

    @pytest.mark.asyncio
    async def test_toggle_blocked_name_round_trip(self, test_db):
        result = await toggle_blocked_name(BlockNameRequest(name="Spammer"))
        assert "Spammer" in result.blocked_names

        result = await toggle_blocked_name(BlockNameRequest(name="Spammer"))
        assert "Spammer" not in result.blocked_names


class TestMessageBlockFiltering:
    @pytest.fixture(autouse=True)
    async def _seed_messages(self, test_db):
        """Seed messages for filtering tests."""
        now = int(time.time())
        blocked_key = "aa" * 32
        normal_key = "bb" * 32

        # Incoming DM from blocked key
        await MessageRepository.create(
            msg_type="PRIV",
            text="blocked dm",
            received_at=now,
            conversation_key=blocked_key,
            sender_timestamp=now,
        )

        # Incoming DM from normal key
        await MessageRepository.create(
            msg_type="PRIV",
            text="normal dm",
            received_at=now + 1,
            conversation_key=normal_key,
            sender_timestamp=now + 1,
        )

        # Outgoing DM to blocked key (should NOT be filtered)
        await MessageRepository.create(
            msg_type="PRIV",
            text="outgoing to blocked",
            received_at=now + 2,
            conversation_key=blocked_key,
            sender_timestamp=now + 2,
            outgoing=True,
        )

        # Channel message from blocked name
        await MessageRepository.create(
            msg_type="CHAN",
            text="BlockedName: spam message",
            received_at=now + 3,
            conversation_key="CC" * 16,
            sender_timestamp=now + 3,
            sender_name="BlockedName",
            sender_key="dd" * 32,
        )

        # Channel message from normal sender
        await MessageRepository.create(
            msg_type="CHAN",
            text="NormalUser: hello",
            received_at=now + 4,
            conversation_key="CC" * 16,
            sender_timestamp=now + 4,
            sender_name="NormalUser",
            sender_key=normal_key,
        )

        # Channel message from blocked sender key
        await MessageRepository.create(
            msg_type="CHAN",
            text="AnotherName: also blocked",
            received_at=now + 5,
            conversation_key="CC" * 16,
            sender_timestamp=now + 5,
            sender_name="AnotherName",
            sender_key=blocked_key,
        )

    @pytest.mark.asyncio
    async def test_get_all_filters_blocked_key_dms(self, test_db):
        blocked_key = "aa" * 32
        msgs = await MessageRepository.get_all(blocked_keys=[blocked_key])
        texts = [m.text for m in msgs]
        assert "blocked dm" not in texts
        assert "normal dm" in texts

    @pytest.mark.asyncio
    async def test_get_all_never_filters_outgoing(self, test_db):
        blocked_key = "aa" * 32
        msgs = await MessageRepository.get_all(blocked_keys=[blocked_key])
        texts = [m.text for m in msgs]
        assert "outgoing to blocked" in texts

    @pytest.mark.asyncio
    async def test_get_all_filters_blocked_name(self, test_db):
        msgs = await MessageRepository.get_all(blocked_names=["BlockedName"])
        texts = [m.text for m in msgs]
        assert "BlockedName: spam message" not in texts
        assert "NormalUser: hello" in texts

    @pytest.mark.asyncio
    async def test_get_all_filters_blocked_sender_key_in_channels(self, test_db):
        blocked_key = "aa" * 32
        msgs = await MessageRepository.get_all(blocked_keys=[blocked_key])
        texts = [m.text for m in msgs]
        assert "AnotherName: also blocked" not in texts

    @pytest.mark.asyncio
    async def test_get_around_filters_blocked(self, test_db):
        # Get a normal message ID to center around
        all_msgs = await MessageRepository.get_all()
        normal_msg = next(m for m in all_msgs if m.text == "normal dm")

        blocked_key = "aa" * 32
        msgs, _, _ = await MessageRepository.get_around(
            message_id=normal_msg.id,
            blocked_keys=[blocked_key],
        )
        texts = [m.text for m in msgs]
        assert "blocked dm" not in texts
        assert "normal dm" in texts
        assert "outgoing to blocked" in texts


class TestUnreadCountsBlockFiltering:
    """Unread counts should exclude messages from blocked keys/names."""

    @pytest.mark.asyncio
    async def test_unread_counts_exclude_blocked_key_dms(self, test_db):
        """Blocked key DMs should not contribute to unread counts."""
        blocked_key = "aa" * 32
        normal_key = "bb" * 32
        now = int(time.time())

        # Set up contacts with last_read_at in the past
        await ContactRepository.upsert({"public_key": blocked_key, "name": "Blocked"})
        await ContactRepository.upsert({"public_key": normal_key, "name": "Normal"})

        # Incoming DMs
        await MessageRepository.create(
            msg_type="PRIV",
            text="blocked msg",
            received_at=now,
            conversation_key=blocked_key,
            sender_timestamp=now,
        )
        await MessageRepository.create(
            msg_type="PRIV",
            text="normal msg",
            received_at=now + 1,
            conversation_key=normal_key,
            sender_timestamp=now + 1,
        )

        result = await MessageRepository.get_unread_counts(
            blocked_keys=[blocked_key],
        )
        assert f"contact-{blocked_key}" not in result["counts"]
        assert result["counts"][f"contact-{normal_key}"] == 1

    @pytest.mark.asyncio
    async def test_unread_counts_exclude_blocked_key_channel_msgs(self, test_db):
        """Blocked key channel messages should not contribute to unread counts."""
        blocked_key = "aa" * 32
        normal_key = "bb" * 32
        chan_key = "CC" * 16
        now = int(time.time())

        await ChannelRepository.upsert(key=chan_key, name="#test")
        await ChannelRepository.update_last_read_at(chan_key, 0)

        await MessageRepository.create(
            msg_type="CHAN",
            text="Blocked: spam",
            received_at=now,
            conversation_key=chan_key,
            sender_timestamp=now,
            sender_name="Blocked",
            sender_key=blocked_key,
        )
        await MessageRepository.create(
            msg_type="CHAN",
            text="Normal: hi",
            received_at=now + 1,
            conversation_key=chan_key,
            sender_timestamp=now + 1,
            sender_name="Normal",
            sender_key=normal_key,
        )

        result = await MessageRepository.get_unread_counts(
            blocked_keys=[blocked_key],
        )
        assert result["counts"][f"channel-{chan_key}"] == 1

    @pytest.mark.asyncio
    async def test_unread_counts_exclude_blocked_name_channel_msgs(self, test_db):
        """Blocked name channel messages should not contribute to unread counts."""
        chan_key = "DD" * 16
        now = int(time.time())

        await ChannelRepository.upsert(key=chan_key, name="#test2")
        await ChannelRepository.update_last_read_at(chan_key, 0)

        await MessageRepository.create(
            msg_type="CHAN",
            text="Spammer: buy stuff",
            received_at=now,
            conversation_key=chan_key,
            sender_timestamp=now,
            sender_name="Spammer",
            sender_key="ee" * 32,
        )
        await MessageRepository.create(
            msg_type="CHAN",
            text="Friend: hello",
            received_at=now + 1,
            conversation_key=chan_key,
            sender_timestamp=now + 1,
            sender_name="Friend",
            sender_key="ff" * 32,
        )

        result = await MessageRepository.get_unread_counts(
            blocked_names=["Spammer"],
        )
        assert result["counts"][f"channel-{chan_key}"] == 1

    @pytest.mark.asyncio
    async def test_unread_counts_exclude_blocked_name_dms(self, test_db):
        """Blocked-name DMs should not contribute to unread counts."""
        blocked_key = "aa" * 32
        normal_key = "bb" * 32
        now = int(time.time())

        await ContactRepository.upsert({"public_key": blocked_key, "name": "Spammer"})
        await ContactRepository.upsert({"public_key": normal_key, "name": "Friend"})

        await MessageRepository.create(
            msg_type="PRIV",
            text="blocked dm",
            received_at=now,
            conversation_key=blocked_key,
            sender_timestamp=now,
            sender_name="Spammer",
        )
        await MessageRepository.create(
            msg_type="PRIV",
            text="allowed dm",
            received_at=now + 1,
            conversation_key=normal_key,
            sender_timestamp=now + 1,
            sender_name="Friend",
        )

        result = await MessageRepository.get_unread_counts(blocked_names=["Spammer"])

        assert f"contact-{blocked_key}" not in result["counts"]
        assert result["counts"][f"contact-{normal_key}"] == 1

    @pytest.mark.asyncio
    async def test_unread_counts_no_block_lists_returns_all(self, test_db):
        """Without block lists, all messages count toward unreads."""
        blocked_key = "aa" * 32
        chan_key = "CC" * 16
        now = int(time.time())

        await ContactRepository.upsert({"public_key": blocked_key, "name": "Someone"})
        await ChannelRepository.upsert(key=chan_key, name="#all")
        await ChannelRepository.update_last_read_at(chan_key, 0)

        await MessageRepository.create(
            msg_type="PRIV",
            text="dm",
            received_at=now,
            conversation_key=blocked_key,
            sender_timestamp=now,
        )
        await MessageRepository.create(
            msg_type="CHAN",
            text="Someone: hi",
            received_at=now + 1,
            conversation_key=chan_key,
            sender_timestamp=now + 1,
            sender_name="Someone",
            sender_key=blocked_key,
        )

        result = await MessageRepository.get_unread_counts()
        assert result["counts"][f"contact-{blocked_key}"] == 1
        assert result["counts"][f"channel-{chan_key}"] == 1

    @pytest.mark.asyncio
    async def test_last_message_times_exclude_blocked_key_conversations(self, test_db):
        """Blocked incoming key traffic should not reseed recent-sort timestamps."""
        blocked_key = "aa" * 32
        normal_key = "bb" * 32
        chan_key = "CC" * 16

        await ContactRepository.upsert({"public_key": blocked_key, "name": "Blocked"})
        await ContactRepository.upsert({"public_key": normal_key, "name": "Normal"})
        await ChannelRepository.upsert(key=chan_key, name="#test")

        await MessageRepository.create(
            msg_type="PRIV",
            text="blocked dm",
            received_at=1000,
            conversation_key=blocked_key,
            sender_timestamp=1000,
        )
        await MessageRepository.create(
            msg_type="PRIV",
            text="normal dm",
            received_at=1001,
            conversation_key=normal_key,
            sender_timestamp=1001,
        )
        await MessageRepository.create(
            msg_type="CHAN",
            text="Blocked: spam",
            received_at=1002,
            conversation_key=chan_key,
            sender_timestamp=1002,
            sender_name="Blocked",
            sender_key=blocked_key,
        )
        await MessageRepository.create(
            msg_type="CHAN",
            text="Normal: hello",
            received_at=1003,
            conversation_key=chan_key,
            sender_timestamp=1003,
            sender_name="Normal",
            sender_key=normal_key,
        )

        result = await MessageRepository.get_unread_counts(blocked_keys=[blocked_key])

        assert f"contact-{blocked_key}" not in result["last_message_times"]
        assert result["last_message_times"][f"contact-{normal_key}"] == 1001
        assert result["last_message_times"][f"channel-{chan_key}"] == 1003

    @pytest.mark.asyncio
    async def test_last_message_times_exclude_blocked_name_channel_msgs(self, test_db):
        """Blocked incoming names should not win the channel's recent timestamp."""
        chan_key = "DD" * 16
        await ChannelRepository.upsert(key=chan_key, name="#test2")

        await MessageRepository.create(
            msg_type="CHAN",
            text="Spammer: buy stuff",
            received_at=2000,
            conversation_key=chan_key,
            sender_timestamp=2000,
            sender_name="Spammer",
            sender_key="ee" * 32,
        )
        await MessageRepository.create(
            msg_type="CHAN",
            text="Friend: hello",
            received_at=1999,
            conversation_key=chan_key,
            sender_timestamp=1999,
            sender_name="Friend",
            sender_key="ff" * 32,
        )

        result = await MessageRepository.get_unread_counts(blocked_names=["Spammer"])

        assert result["last_message_times"][f"channel-{chan_key}"] == 1999

    @pytest.mark.asyncio
    async def test_last_message_times_exclude_blocked_name_dms(self, test_db):
        """Blocked incoming DM names should not reseed recent-sort timestamps."""
        blocked_key = "aa" * 32
        normal_key = "bb" * 32

        await ContactRepository.upsert({"public_key": blocked_key, "name": "Spammer"})
        await ContactRepository.upsert({"public_key": normal_key, "name": "Friend"})

        await MessageRepository.create(
            msg_type="PRIV",
            text="blocked dm",
            received_at=3000,
            conversation_key=blocked_key,
            sender_timestamp=3000,
            sender_name="Spammer",
        )
        await MessageRepository.create(
            msg_type="PRIV",
            text="allowed dm",
            received_at=2999,
            conversation_key=normal_key,
            sender_timestamp=2999,
            sender_name="Friend",
        )

        result = await MessageRepository.get_unread_counts(blocked_names=["Spammer"])

        assert f"contact-{blocked_key}" not in result["last_message_times"]
        assert result["last_message_times"][f"contact-{normal_key}"] == 2999

    @pytest.mark.asyncio
    async def test_first_unread_ids_skip_blocked_messages(self, test_db):
        """The unread divider must not anchor to a message the client hides."""
        chan_key = "DD" * 16
        prefix_key = "abcdef12"  # DM stored under a key prefix: no contacts row
        await ChannelRepository.upsert(key=chan_key, name="#test")
        await ChannelRepository.update_last_read_at(chan_key, 1000)

        chan_ids = []
        for i, name in enumerate(["Spammer", "Spammer", "Friend", "Friend"]):
            chan_ids.append(
                await MessageRepository.create(
                    msg_type="CHAN",
                    text=f"{name}: {i}",
                    received_at=1001,
                    conversation_key=chan_key,
                    sender_timestamp=1001 + i,
                    sender_name=name,
                )
            )
        dm_ids = []
        for i, name in enumerate(["Spammer", "Friend"]):
            dm_ids.append(
                await MessageRepository.create(
                    msg_type="PRIV",
                    text=f"dm {i}",
                    received_at=1001,
                    conversation_key=prefix_key,
                    sender_timestamp=1001 + i,
                    sender_name=name,
                )
            )

        result = await MessageRepository.get_unread_counts(blocked_names=["Spammer"])

        assert result["counts"][f"channel-{chan_key}"] == 2
        assert result["first_unread_ids"][f"channel-{chan_key}"] == chan_ids[2]
        assert result["counts"][f"contact-{prefix_key}"] == 1
        assert result["first_unread_ids"][f"contact-{prefix_key}"] == dm_ids[1]


class TestWatchWords:
    """Watch words count as mentions, like @[radio name]."""

    @pytest.mark.asyncio
    async def test_unread_mention_flag_and_mentions_query(self, test_db):
        from app.repository import ChannelRepository, MessageRepository

        key = "AB" * 16
        await ChannelRepository.upsert(key=key, name="#local")
        for i, text in enumerate(["Al: net check tonight", "Bo: nothing here"]):
            await MessageRepository.create(
                msg_type="CHAN",
                text=text,
                conversation_key=key,
                sender_timestamp=1000 + i,
                received_at=1000 + i,
            )

        plain = await MessageRepository.get_unread_counts("Me")
        watched = await MessageRepository.get_unread_counts("Me", watch_words=["NET CHECK"])
        assert f"channel-{key}" not in plain["mentions"]
        assert watched["mentions"][f"channel-{key}"] is True

        hits = await MessageRepository.get_all(mention_name="Me", watch_words=["net check"])
        assert [m.text for m in hits] == ["Al: net check tonight"]


class TestWatchWordSettings:
    @pytest.mark.asyncio
    async def test_cleaned_and_limited(self, test_db):
        from fastapi import HTTPException

        from app.routers.settings import MAX_WATCH_WORDS, clean_watch_words

        assert clean_watch_words(["  net  check ", "Net Check", "", "wx"]) == ["net check", "wx"]
        with pytest.raises(HTTPException):
            clean_watch_words(["x"])
        with pytest.raises(HTTPException):
            clean_watch_words([f"word{i}" for i in range(MAX_WATCH_WORDS + 1)])

    @pytest.mark.asyncio
    async def test_saved_and_read_back(self, test_db):
        from app.repository import AppSettingsRepository

        await AppSettingsRepository.update(watch_words=["net check"])
        assert (await AppSettingsRepository.get()).watch_words == ["net check"]


@pytest.mark.asyncio
async def test_blocked_senders_do_not_reach_apprise(test_db):
    from unittest.mock import AsyncMock, patch

    from app.fanout.apprise_mod import AppriseModule

    key = "ab" * 32
    await AppSettingsRepository.toggle_blocked_key(key)
    await AppSettingsRepository.toggle_blocked_name("Spam")
    module = AppriseModule("x", {"urls": "json://example.com"})
    with patch.object(module, "_deliver", new=AsyncMock()) as deliver:
        for message in (
            {"type": "PRIV", "conversation_key": key.upper(), "text": "hi"},
            {"type": "CHAN", "conversation_key": "CC", "sender_key": key, "text": "Al: hi"},
            {"type": "CHAN", "conversation_key": "CC", "sender_name": "Spam", "text": "Spam: hi"},
        ):
            await module.on_message(message)
        deliver.assert_not_awaited()
        await module.on_message(
            {"type": "CHAN", "conversation_key": "CC", "sender_name": "Al", "text": "Al: hi"}
        )
        deliver.assert_awaited_once()


class TestReactionsToBlockedPeople:
    """A reaction to someone blocked is hidden, not only messages from them."""

    CHANNEL = "EE" * 16
    BOB = "aa" * 32
    HIDDEN = [
        ("Alice", "Alice: 👍@[Bob]\nb45pc4ek"),
        ("Alice", "Alice: @[Bob]❤️\ntpmh79ve"),
        ("Alice", "Alice: @[Bob] r:12ab:00"),
        (None, "Alice: @[Bob] r:12ab:01"),
        ("A: B", "A: B: 👍@[Bob]\nb45pc4ek"),
    ]
    VISIBLE = [
        ("Alice", "Alice: 👍@[Carol]\nb45pc4ek"),
        ("Alice", "Alice: 👍@[Bobby]\nb45pc4ek"),
        ("Alice", "Alice: @[Bob] r:12ab:ff"),  # no such emoji
        ("Alice", "Alice: @[Bob] nice antenna"),
        ("Alice", "Alice: see you @[Bob]\ntomorrow"),  # "tomorrow" is a valid hash
        ("Alice", "Alice: r:12ab:00"),
        ("Alice", "Alice: hello"),
    ]
    MINE = "Me: 👍@[Bob]\nb45pc4ek"

    @pytest.fixture(params=["name", "key"])
    async def blocks(self, request, test_db):
        await ContactRepository.upsert({"public_key": self.BOB, "name": "Bob"})
        await ContactRepository.upsert({"public_key": "bb" * 32})  # no name
        if request.param == "name":
            await AppSettingsRepository.toggle_blocked_name("Bob")
            return {"blocked_names": ["Bob"]}
        await AppSettingsRepository.toggle_blocked_key(self.BOB)
        await AppSettingsRepository.toggle_blocked_key("bb" * 32)
        return {"blocked_keys": [self.BOB, "bb" * 32]}

    @pytest.mark.asyncio
    async def test_hidden_from_chat_and_unread(self, blocks):
        await ChannelRepository.upsert(key=self.CHANNEL, name="#react")
        await ChannelRepository.update_last_read_at(self.CHANNEL, 0)
        now = int(time.time())
        rows = [*self.HIDDEN, *self.VISIBLE, ("Me", self.MINE)]
        for i, (sender, text) in enumerate(rows):
            await MessageRepository.create(
                msg_type="CHAN",
                text=text,
                received_at=now + i,
                conversation_key=self.CHANNEL,
                sender_timestamp=now + i,
                sender_name=sender,
                outgoing=text == self.MINE,
            )

        expected = {text for _, text in self.VISIBLE} | {self.MINE}
        messages = await MessageRepository.get_all(**blocks)
        assert {m.text for m in messages} == expected
        around, _, _ = await MessageRepository.get_around(message_id=messages[0].id, **blocks)
        assert {m.text for m in around} == expected
        unreads = await MessageRepository.get_unread_counts(**blocks)
        assert unreads["counts"][f"channel-{self.CHANNEL}"] == len(self.VISIBLE)

    @pytest.mark.asyncio
    async def test_not_announced(self, blocks):
        from app.services.block_list import is_blocked

        def event(sender, text, **extra):
            return {
                "type": "CHAN",
                "conversation_key": self.CHANNEL,
                "sender_name": sender,
                "text": text,
                **extra,
            }

        for row in self.HIDDEN:
            assert await is_blocked(event(*row)), row
        for row in self.VISIBLE:
            assert not await is_blocked(event(*row)), row
        assert not await is_blocked(event("Me", self.MINE, outgoing=True))

    @pytest.mark.asyncio
    async def test_reader_connections_have_the_function(self, tmp_path):
        """A file database reads through its own connections."""
        from app.database import Database

        database = Database(str(tmp_path / "t.db"))
        await database.connect()
        try:
            async with database.readonly() as conn:
                async with conn.execute(
                    "SELECT reaction_target(?, ?)", (self.HIDDEN[0][1], "Alice")
                ) as cursor:
                    assert (await cursor.fetchone())[0] == "Bob"
        finally:
            await database.disconnect()
