"""Area alerts: which are picked, how they read, and that each goes out once."""

from datetime import datetime
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from app.models import AreaAlertSettings, AreaCounty
from app.repository import AppSettingsRepository, AreaAlertRepository
from app.services import area_alerts
from app.services.area_alerts import (
    AreaAlertMonitor,
    fit,
    read_earthquakes,
    read_space_weather,
    read_weather_alerts,
)

NOW = int(datetime.fromisoformat("2026-12-21T19:50:00-05:00").timestamp())
MECK = AreaCounty(id="NCC119", name="Mecklenburg")
GASTON = AreaCounty(id="NCC071", name="Gaston")
CHANNEL = "AB" * 16


def _settings(**extra) -> AreaAlertSettings:
    return AreaAlertSettings(enabled=True, counties=[MECK, GASTON], **extra)


def _alert(event: str, ident: str = "a", **extra) -> dict:
    vtec = extra.pop("vtec", None)
    parameters = {**({"VTEC": [vtec]} if vtec else {}), **extra.pop("parameters", {})}
    return {
        "properties": {
            "id": ident,
            "event": event,
            "status": "Actual",
            "messageType": "Alert",
            "sent": "2026-12-21T19:49:00-05:00",
            "expires": "2026-12-21T20:45:00-05:00",
            "geocode": {"SAME": ["037119"], "UGC": ["NCZ071"]},
            "parameters": parameters,
            **extra,
        }
    }


def _read(*features, known=(), **settings):
    return read_weather_alerts(list(features), _settings(**settings), set(known), NOW)


def test_reads_like_a_sentence_in_local_time():
    [alert] = _read(_alert("Tornado Warning", geocode={"SAME": ["037119", "037071", "045091"]}))
    assert alert.text == "⚠️ Tornado Warning: Mecklenburg, Gaston until 8:45 PM."
    assert alert.urgent
    [later] = _read(_alert("Flood Warning", ends="2026-12-22T00:05:00-05:00"))
    assert later.text == "⚠️ Flood Warning: Mecklenburg until Tue 12:05 AM."
    assert not later.urgent


def test_only_the_chosen_kinds_and_counties():
    kinds = ["Tornado Warning", "Tornado Watch", "Wind Advisory", "Child Abduction Emergency"]
    features = [_alert(event, event) for event in [*kinds, "Test"]]

    def events(**settings):
        return [a.title for a in _read(*features, **settings)]

    assert events() == [kinds[0], kinds[3]]
    assert events(weather="watches", emergencies=False) == kinds[:2]
    assert events(weather="all") == kinds
    assert events(weather="off") == kinds[3:]
    assert _read(_alert("Tornado Warning", geocode={"SAME": ["045091"]})) == []
    assert _read(_alert("Tornado Warning", messageType="Cancel")) == []
    assert _read(_alert("Tornado Warning", status="Exercise")) == []
    assert _read(_alert("Tornado Warning", expires="2026-12-21T19:00:00-05:00")) == []


def test_an_update_is_the_same_event_until_it_turns_grave():
    vtec = "/O.{}.KGSP.TO.W.0012.261222T0040Z-261222T0145Z/"
    [first] = _read(_alert("Tornado Warning", "a", vtec=vtec.format("NEW")))
    update = _alert("Tornado Warning", "b", vtec=vtec.format("CON"))
    assert _read(update, known=[first.key]) == []
    # Two parts of one event become one alert.
    assert len(_read(_alert("Tornado Warning", "a", vtec=vtec.format("NEW")), update)) == 1

    grave = _alert(
        "Tornado Warning",
        "c",
        vtec=vtec.format("CON"),
        parameters={"tornadoDamageThreat": ["CATASTROPHIC"]},
    )
    assert [a.title for a in _read(grave, known=[first.key])] == ["Tornado Warning (most severe)"]

    # Without a VTEC code, an update names the messages before it.
    amber = _alert("Child Abduction Emergency", "z", references=[{"identifier": "y"}])
    assert [(a.key, a.text) for a in _read(amber, known=["nws:y"])] == [("nws:z", "")]


def test_an_emergency_says_what_it_is_about():
    text = "Silver Honda\nCivic, plate ABC123."
    [alert] = _read(_alert("Child Abduction Emergency", description=text))
    assert alert.text.endswith("until 8:45 PM. Silver Honda Civic, plate ABC123.")
    short = fit(alert.text, 90)
    assert len(short.encode()) <= 90 and short.endswith("…")


def test_earthquakes_near_a_county_only():
    def quake(ident, mag, lat, lon, age=60):
        return {
            "id": ident,
            "properties": {"mag": mag, "place": "5 km N of Here", "time": (NOW - age) * 1000},
            "geometry": {"coordinates": [lon, lat, 5]},
        }

    found = read_earthquakes(
        [
            quake("near", 4.2, 35.5, -80.5),
            quake("weak", 2.6, 35.5, -80.5),
            quake("far", 6, 40, -120),
            quake("old", 5, 35.5, -80.5, age=7200),
        ],
        [(35.2, -80.8)],
        4,
        NOW,
    )
    assert [a.text for a in found] == ["⚠️ Earthquake M4.2, 5 km N of Here."]


def test_space_weather_from_strong_up():
    scales = {
        "0": {
            "DateStamp": "2026-12-21",
            "G": {"Scale": "4", "Text": "severe"},
            "R": {"Scale": "2", "Text": "moderate"},
        }
    }
    [storm] = read_space_weather(scales, NOW)
    assert storm.text.startswith("⚠️ Geomagnetic storm G4 (severe).")
    assert read_space_weather({"0": {"G": {"Scale": None}}}, NOW) == []


@pytest.fixture
def feed(monkeypatch):
    """What the weather service answers: a list of features, or an exception."""
    state: dict = {"features": []}

    def handler(request: httpx.Request) -> httpx.Response:
        if state.get("down"):
            raise httpx.ConnectError("down")
        state["url"] = str(request.url)
        return httpx.Response(200, json={"features": state["features"]})

    monkeypatch.setattr(
        area_alerts,
        "_client",
        lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    return state


async def test_each_alert_goes_out_once_to_me_and_the_channel(test_db, feed):
    settings = _settings(channel_key=CHANNEL, since=NOW - 3600)
    await AppSettingsRepository.update(area_alerts=settings.model_dump())
    old = _alert("Flood Warning", "old", sent="2026-12-21T10:00:00-05:00")
    feed["features"] = [old, _alert("Tornado Warning", "new")]
    monitor = AreaAlertMonitor()

    with (
        patch.object(area_alerts, "notify_user", new=AsyncMock()) as notify,
        patch.object(area_alerts, "send_to_channel", new=AsyncMock()) as send,
    ):
        send.side_effect = RuntimeError("Radio not connected")
        await monitor.check_once(NOW)
        send.side_effect = None
        await monitor.check_once(NOW + 60)
        await monitor.check_once(NOW + 120)

    assert "area=NC" in feed["url"]
    assert [c.args[0].title for c in notify.await_args_list] == ["Tornado Warning"]
    assert [c.args[0] for c in send.await_args_list] == [CHANNEL, CHANNEL]  # failed, then sent
    assert monitor.last_ok == NOW + 120
    recent = {r.key: r for r in await AreaAlertRepository.get_recent(10)}
    assert recent["nws:new"].channel_state == "sent"
    assert (recent["nws:old"].announced, recent["nws:old"].channel_state) == (False, None)


async def test_a_busy_hour_and_an_expired_alert_stay_off_the_channel(test_db, feed):
    await AppSettingsRepository.update(area_alerts=_settings(channel_key=CHANNEL).model_dump())
    feed["features"] = [_alert("Flood Warning", f"t{i:02}") for i in range(12)]
    monitor = AreaAlertMonitor()
    with (
        patch.object(area_alerts, "notify_user", new=AsyncMock()) as notify,
        patch.object(area_alerts, "send_to_channel", new=AsyncMock()) as send,
    ):
        await monitor.check_once(NOW)
        assert (notify.await_count, send.await_count) == (12, area_alerts.MAX_CHANNEL_PER_HOUR)

        # A dangerous one still gets through.
        feed["features"] = [_alert("Tornado Warning", "tornado")]
        await monitor.check_once(NOW + 60)

        ends = "2026-12-22T09:00:00-05:00"
        feed["features"] = [_alert("Tornado Warning", "late", ends=ends)]
        send.side_effect = RuntimeError("Radio not connected")
        await monitor.check_once(NOW + 120)
        send.side_effect = None
        await monitor.check_once(NOW + 120 + area_alerts.CHANNEL_WAIT_SECONDS + 60)
    states = {r.key: r.channel_state for r in await AreaAlertRepository.get_recent(20)}
    assert states["nws:t11"] == "limited"
    assert states["nws:tornado"] == "sent"
    assert states["nws:late"] == "missed"


async def test_a_chain_of_updates_is_announced_once(test_db, feed):
    await AppSettingsRepository.update(area_alerts=_settings().model_dump())
    monitor = AreaAlertMonitor()
    with patch.object(area_alerts, "notify_user", new=AsyncMock()) as notify:
        for step, (ident, before) in enumerate([("a", None), ("b", "a"), ("c", "b"), ("d", "c")]):
            references = [{"identifier": before}] if before else []
            feed["features"] = [_alert("Child Abduction Emergency", ident, references=references)]
            await monitor.check_once(NOW + step * 60)
    assert notify.await_count == 1
    assert len(await AreaAlertRepository.get_recent(10)) == 1


async def test_off_asks_nobody_and_a_failure_is_reported(test_db, feed):
    monitor = AreaAlertMonitor()
    await monitor.check_once(NOW)
    assert "url" not in feed

    await AppSettingsRepository.update(area_alerts=_settings().model_dump())
    feed["down"] = True
    await monitor.check_once(NOW)
    assert monitor.error == "Could not reach National Weather Service"


async def test_settings_and_test_endpoint(test_db, client):
    body = {"enabled": True, "counties": [MECK.model_dump()], "since": 5}
    saved = (await client.patch("/api/settings", json={"area_alerts": body})).json()["area_alerts"]
    assert saved["since"] > 5
    again = await client.patch("/api/settings", json={"area_alerts": {**body, "weather": "all"}})
    assert again.json()["area_alerts"]["since"] == saved["since"]
    bad = {"area_alerts": {"counties": [{"id": "../x", "name": "x"}]}}
    assert (await client.patch("/api/settings", json=bad)).status_code == 422

    assert (await client.post("/api/area-alerts/test?target=channel")).status_code == 400
    with patch("app.routers.area_alerts.notify_user", new=AsyncMock()) as notify:
        assert (await client.post("/api/area-alerts/test?target=me")).status_code == 200
    assert notify.await_args.args[0].text.startswith("TEST")
    assert (await client.get("/api/area-alerts")).json()["recent"] == []


async def test_an_unconfirmed_channel_send_is_not_repeated(test_db, feed):
    from fastapi import HTTPException

    from app.services.message_send import NO_RADIO_RESPONSE_AFTER_SEND_DETAIL as UNCONFIRMED

    await AppSettingsRepository.update(area_alerts=_settings(channel_key=CHANNEL).model_dump())
    feed["features"] = [_alert("Tornado Warning", "new")]
    monitor = AreaAlertMonitor()
    unconfirmed = AsyncMock(side_effect=HTTPException(status_code=422, detail=UNCONFIRMED))
    with (
        patch.object(area_alerts, "notify_user", new=AsyncMock()),
        patch.object(area_alerts, "send_to_channel", new=unconfirmed) as send,
    ):
        await monitor.check_once(NOW)
        await monitor.check_once(NOW + 60)
    send.assert_awaited_once()
    [alert] = await AreaAlertRepository.get_recent(1)
    assert alert.channel_state == "unconfirmed"
