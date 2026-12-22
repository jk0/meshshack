"""Regressions found while reviewing contacts, telemetry, history and add-ons."""

from contextlib import asynccontextmanager
from datetime import UTC, datetime
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from meshcore import EventType

from app import radio_sync
from app.decoder import DecryptedGroupText, PacketInfo, PayloadType, RouteType
from app.fanout import mqtt_ha
from app.fanout.webhook import WebhookModule
from app.models import AppSettings, Contact, ContactUpsert
from app.radio import RadioDisconnectedError
from app.region_resolver import compute_transport_code, packet_region
from app.repository import AppSettingsRepository, ContactRepository, MessageRepository
from app.repository.fanout import FanoutConfigRepository
from app.websocket import WebSocketManager

KEY_A = "aa" * 32
KEY_B = "bb" * 32


def _contact(key: str, **fields) -> Contact:
    return Contact(
        **{
            "public_key": key,
            "name": key[:4],
            "type": 2,
            "direct_path": "aabb",
            "direct_path_len": 1,
            "direct_path_hash_mode": 1,
            **fields,
        }
    )


def _radio(mc):
    @asynccontextmanager
    async def operation(*_args, **_kwargs):
        yield mc

    return operation


class TestContactRows:
    @pytest.mark.asyncio
    async def test_an_advert_keeps_the_flags_the_radio_reported(self, test_db):
        await ContactRepository.upsert(ContactUpsert(public_key=KEY_A, name="Alice", flags=5))
        await ContactRepository.upsert(ContactUpsert(public_key=KEY_A, name="Alice 2"))
        contact = await ContactRepository.get_by_key(KEY_A)
        assert contact is not None
        assert (contact.name, contact.flags) == ("Alice 2", 5)

        await ContactRepository.upsert(ContactUpsert(public_key=KEY_A, flags=0))
        contact = await ContactRepository.get_by_key(KEY_A)
        assert contact is not None and contact.flags == 0

    @pytest.mark.asyncio
    async def test_blank_radio_fields_erase_nothing(self, test_db):
        await ContactRepository.upsert(
            ContactUpsert(public_key=KEY_A, name="Alice", lat=35.1, lon=-80.9)
        )
        await ContactRepository.upsert(
            ContactUpsert.from_radio_dict(KEY_A, {"adv_name": "", "adv_lat": 0.0, "adv_lon": 0.0})
        )
        contact = await ContactRepository.get_by_key(KEY_A)
        assert contact is not None
        assert (contact.name, contact.lat, contact.lon) == ("Alice", 35.1, -80.9)

    @pytest.mark.asyncio
    async def test_a_favorite_stays_one_when_its_full_key_arrives(self, test_db):
        await ContactRepository.upsert(ContactUpsert(public_key=KEY_A[:12]))
        await ContactRepository.set_favorite(KEY_A[:12], True)
        await ContactRepository.upsert(ContactUpsert(public_key=KEY_A, name="Alice"))
        await ContactRepository.promote_prefix_placeholders(KEY_A)
        contact = await ContactRepository.get_by_key(KEY_A)
        assert contact is not None and contact.favorite

    @pytest.mark.asyncio
    async def test_the_last_week_of_activity_is_seven_days(self, test_db):
        now = 2_000_000_000
        for days in (0, 5, 7):
            await MessageRepository.create(
                msg_type="CHAN",
                text=f"Bob: {days}",
                conversation_key="22" * 16,
                sender_timestamp=now - days * 86400,
                received_at=now - days * 86400,
                sender_name="Bob",
            )
        _, weekly = await MessageRepository.get_sender_name_activity_series("Bob", now)
        assert len(weekly) == 26
        assert [bucket.message_count for bucket in weekly[-2:]] == [1, 2]


class TestContactReconcile:
    @pytest.mark.asyncio
    async def test_a_refused_contact_is_given_up_and_the_rest_still_load(self):
        async def add(payload):
            refused = payload["public_key"] == KEY_A
            return MagicMock(type=EventType.ERROR if refused else EventType.OK, payload={})

        mc = MagicMock()
        mc.get_contact_by_key_prefix.return_value = None
        mc.commands.add_contact = AsyncMock(side_effect=add)
        manager = MagicMock(is_connected=True, meshcore=mc, radio_operation=_radio(mc))
        with (
            patch("app.radio_sync.radio_manager", manager),
            patch("app.radio_sync.CONTACT_RECONCILE_YIELD_SECONDS", 0),
            patch(
                "app.radio_sync.get_contacts_selected_for_radio_sync",
                new=AsyncMock(return_value=[_contact(KEY_A), _contact(KEY_B)]),
            ),
        ):
            await radio_sync._reconcile_radio_contacts_in_background(
                initial_radio_contacts={}, expected_mc=mc
            )
        tried = [call.args[0]["public_key"] for call in mc.commands.add_contact.call_args_list]
        assert tried.count(KEY_A) == radio_sync.CONTACT_RECONCILE_MAX_ATTEMPTS
        assert tried.count(KEY_B) == 1

    @pytest.mark.asyncio
    @pytest.mark.parametrize("answer", [EventType.OK, EventType.ERROR])
    async def test_deleting_a_contact_clears_the_library_copy(self, test_db, client, answer):
        await ContactRepository.upsert(ContactUpsert(public_key=KEY_A, name="Alice"))
        mc = MagicMock(_contacts={KEY_A: {}})
        mc.commands.remove_contact = AsyncMock(return_value=MagicMock(type=answer, payload={}))
        with patch("app.routers.contacts.radio_manager") as manager:
            manager.is_connected = True
            manager.radio_operation = _radio(mc)
            response = await client.delete(f"/api/contacts/{KEY_A}")
        assert response.status_code == 200
        assert (KEY_A in mc._contacts) is (answer == EventType.ERROR)


class TestTelemetryCycle:
    @pytest.mark.asyncio
    async def test_a_disconnect_does_not_end_the_cycle_with_an_error(self):
        manager = MagicMock(is_connected=True)
        manager.radio_operation.side_effect = RadioDisconnectedError("gone")
        settings = AppSettings(tracked_telemetry_repeaters=[KEY_A, KEY_B])
        with (
            patch("app.radio_sync.radio_manager", manager),
            patch("app.radio_sync.AppSettingsRepository.get", new=AsyncMock(return_value=settings)),
            patch(
                "app.radio_sync.ContactRepository.get_by_key",
                new=AsyncMock(side_effect=lambda key: _contact(key)),
            ),
            patch("app.radio_sync.asyncio.sleep", new=AsyncMock()),
        ):
            await radio_sync._run_telemetry_cycle()
        assert manager.radio_operation.called

    @pytest.mark.asyncio
    async def test_the_list_that_is_not_due_still_gets_its_hourly_poll(self):
        # Eight repeaters may be polled every 8 hours, one contact every hour.
        settings = AppSettings(
            tracked_telemetry_repeaters=[f"{i:02x}" * 32 for i in range(8)],
            tracked_telemetry_contacts=[KEY_A],
            telemetry_interval_hours=1,
            telemetry_routed_hourly=True,
        )
        cycle = AsyncMock()
        with (
            patch("app.radio_sync.AppSettingsRepository.get", new=AsyncMock(return_value=settings)),
            patch("app.radio_sync._run_telemetry_cycle", new=cycle),
        ):
            await radio_sync._maybe_run_scheduled_cycle(datetime(2026, 4, 16, 9, tzinfo=UTC))
        assert [call.kwargs for call in cycle.call_args_list] == [
            {"collect_repeaters": False, "collect_contacts": True},
            {"routed_only": True, "collect_repeaters": True, "collect_contacts": False},
        ]


class TestHistoricalRegion:
    @staticmethod
    def _packet(codes):
        return PacketInfo(
            route_type=RouteType.TRANSPORT_FLOOD,
            payload_type=PayloadType.GROUP_TEXT,
            payload_version=0,
            path_length=0,
            path=b"",
            payload=b"payload",
            transport_codes=codes,
        )

    def test_packet_region(self):
        code = compute_transport_code("nl-gr", int(PayloadType.GROUP_TEXT), b"payload")
        assert code is not None
        assert packet_region(self._packet((code, 0)), ["de-by", "nl-gr"]) == (code, "nl-gr")
        assert packet_region(self._packet((code, 0)), []) == (code, None)
        assert packet_region(self._packet(None), ["nl-gr"]) == (None, None)
        assert packet_region(None, ["nl-gr"]) == (None, None)

    @pytest.mark.asyncio
    async def test_older_messages_of_an_added_channel_get_their_region(self, test_db):
        from app.routers import channels

        await AppSettingsRepository.update(known_regions=["nl-gr"])
        code = compute_transport_code("nl-gr", int(PayloadType.GROUP_TEXT), b"payload")
        assert code is not None

        async def stored():
            yield 1, b"raw", 1_700_000_000

        create = AsyncMock(return_value=1)
        with (
            patch.object(
                channels.RawPacketRepository, "get_undecrypted_count", new=AsyncMock(return_value=1)
            ),
            patch.object(channels.RawPacketRepository, "stream_all_undecrypted", new=stored),
            patch.object(channels, "parse_packet", return_value=self._packet((code, 0))),
            patch.object(
                channels,
                "try_decrypt_packet_with_channel_key",
                return_value=DecryptedGroupText(
                    timestamp=1, flags=0, sender="Bob", message="hi", channel_hash="00"
                ),
            ),
            patch.object(channels, "create_message_from_decrypted", new=create),
        ):
            await channels._run_historical_channel_decryption_for_channels(
                [(bytes(16), "00" * 16, "#test")]
            )
        assert create.await_args is not None
        assert create.await_args.kwargs["region"] == "nl-gr"
        assert create.await_args.kwargs["transport_code"] == code


class TestAddOns:
    @pytest.mark.asyncio
    async def test_a_timeout_without_text_is_still_an_error(self):
        module = WebhookModule("hook", {"url": "https://example.com/hook"})
        await module.start()
        try:
            assert module._client is not None
            with patch.object(
                module._client, "request", new=AsyncMock(side_effect=httpx.ReadTimeout(""))
            ):
                await module.on_message({"type": "CHAN", "text": "hi", "outgoing": False})
            assert module.last_error == "ReadTimeout"
            assert module.status == "error"
        finally:
            await module.stop()

    @pytest.mark.asyncio
    async def test_one_with_a_config_no_longer_accepted_can_be_turned_off(self, test_db):
        from fastapi import HTTPException

        from app.routers.fanout import FanoutConfigUpdate, update_fanout_config

        stored = await FanoutConfigRepository.create(
            config_type="webhook",
            name="Old",
            config={"url": "not a url"},
            scope={"messages": "all", "raw_packets": "none"},
            enabled=True,
        )
        with patch("app.routers.fanout.fanout_manager.reload_config", new=AsyncMock()):
            updated = await update_fanout_config(stored["id"], FanoutConfigUpdate(enabled=False))
            assert updated["enabled"] is False
            with pytest.raises(HTTPException):
                await update_fanout_config(stored["id"], FanoutConfigUpdate(enabled=True))

    @pytest.mark.asyncio
    async def test_home_assistant_readings_outlast_the_interval(self):
        async def expiry(hours):
            settings = AppSettings(
                tracked_telemetry_repeaters=[KEY_A], telemetry_interval_hours=hours
            )
            with patch(
                "app.repository.AppSettingsRepository.get", new=AsyncMock(return_value=settings)
            ):
                return await mqtt_ha._telemetry_expiry_seconds()

        assert await expiry(1) == 36000
        assert await expiry(24) == 26 * 3600

    @pytest.mark.asyncio
    async def test_home_assistant_is_told_of_a_new_interval(self):
        module = mqtt_ha.MqttHaModule("ha", {"tracked_repeaters": [KEY_A]})
        module._publisher = MagicMock(connected=True, publish=AsyncMock())
        discovery = AsyncMock()
        module._publish_discovery = discovery  # type: ignore[method-assign]
        reading = {"public_key": KEY_A, "battery_volts": 4.1}
        with patch.object(
            mqtt_ha, "_telemetry_expiry_seconds", new=AsyncMock(return_value=26 * 3600)
        ):
            await module.on_telemetry(reading)
            assert discovery.await_count == 1
            module._telemetry_expiry = 26 * 3600
            await module.on_telemetry(reading)
            assert discovery.await_count == 1


@pytest.mark.asyncio
async def test_a_dropped_browser_no_longer_counts_as_reading():
    manager = WebSocketManager()
    dead = AsyncMock()
    await manager.connect(dead)
    manager._viewing[dead] = MagicMock()
    dead.send_text.side_effect = Exception("gone")
    await manager.broadcast("test", {})
    assert dead not in manager._viewing
