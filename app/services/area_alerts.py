"""Official alerts for chosen US counties, to the user and, if asked, to a channel.

Off by default. Sources, all public and without a key:

- National Weather Service: weather, and the emergencies officials send through
  it (AMBER alerts, evacuations, shelter in place, hazardous materials, ...).
- USGS: earthquakes near the chosen counties.
- NOAA Space Weather Prediction Center: storms strong enough to upset radio.

One event is announced once. The NWS reissues an alert as it changes; those
updates share an event code (VTEC) or refer back to the first, so they are not
sent again, unless a warning is raised to its gravest wording.

This is a convenience and says so: feeds, the internet connection and the
radio can all fail. It never replaces a weather radio or phone alerts.
"""

import asyncio
import logging
import math
import time
from datetime import datetime
from typing import Any

import httpx

from app.models import AreaAlertSettings, AreaCounty
from app.repository import AppSettingsRepository, AreaAlertRepository
from app.repository.area_alerts import AreaAlert
from app.services.message_send import may_have_been_sent

logger = logging.getLogger(__name__)

NWS = "https://api.weather.gov"
USGS_FEED = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson"
SPACE_WEATHER_FEED = "https://services.swpc.noaa.gov/products/noaa-scales.json"
_HEADERS = {"User-Agent": "RemoteTerm", "Accept": "application/geo+json, application/json"}
_TIMEOUT = httpx.Timeout(20.0, connect=10.0)

STARTUP_DELAY_SECONDS = 45
CHECK_INTERVAL_SECONDS = 60
SPACE_WEATHER_INTERVAL_SECONDS = 600
# A channel is shared: past this many in an hour, alerts go to the user only.
# Room is kept for the urgent ones, so routine advisories cannot crowd them out.
MAX_CHANNEL_PER_HOUR = 10
MAX_URGENT_CHANNEL_PER_HOUR = 20
# While the radio is away, a channel alert waits this long and is then dropped.
CHANNEL_WAIT_SECONDS = 1800
QUAKE_RADIUS_KM = 300
QUAKE_MAX_AGE_SECONDS = 3600
SPACE_WEATHER_LEVEL = 3
KEPT_SECONDS = 30 * 86400

# Not about weather; sent by police, emergency managers and the like.
EMERGENCIES = frozenset(
    {
        "911 Telephone Outage",
        "Blue Alert",
        "Child Abduction Emergency",
        "Civil Danger Warning",
        "Civil Emergency Message",
        "Earthquake Warning",
        "Evacuation Immediate",
        "Fire Warning",
        "Hazardous Materials Warning",
        "Law Enforcement Warning",
        "Local Area Emergency",
        "Nuclear Power Plant Warning",
        "Radiological Hazard Warning",
        "Shelter In Place Warning",
    }
)
# Warnings to act on at once: these come through quiet hours.
URGENT = EMERGENCIES | {
    "Avalanche Warning",
    "Dust Storm Warning",
    "Extreme Wind Warning",
    "Flash Flood Warning",
    "Hurricane Warning",
    "Severe Thunderstorm Warning",
    "Snow Squall Warning",
    "Storm Surge Warning",
    "Tornado Warning",
    "Tsunami Warning",
    "Volcano Warning",
}
_IGNORED = frozenset({"Test", "Administrative Message", "Short Term Forecast"})
_GRAVE = {"CATASTROPHIC", "DESTRUCTIVE"}

# fmt: off
STATE_FIPS = {
    "AL": "01", "AK": "02", "AZ": "04", "AR": "05", "CA": "06", "CO": "08", "CT": "09",
    "DE": "10", "DC": "11", "FL": "12", "GA": "13", "HI": "15", "ID": "16", "IL": "17",
    "IN": "18", "IA": "19", "KS": "20", "KY": "21", "LA": "22", "ME": "23", "MD": "24",
    "MA": "25", "MI": "26", "MN": "27", "MS": "28", "MO": "29", "MT": "30", "NE": "31",
    "NV": "32", "NH": "33", "NJ": "34", "NM": "35", "NY": "36", "NC": "37", "ND": "38",
    "OH": "39", "OK": "40", "OR": "41", "PA": "42", "RI": "44", "SC": "45", "SD": "46",
    "TN": "47", "TX": "48", "UT": "49", "VT": "50", "VA": "51", "WA": "53", "WV": "54",
    "WI": "55", "WY": "56", "AS": "60", "GU": "66", "MP": "69", "PR": "72", "VI": "78",
}
# fmt: on

# County id -> centre, looked up when earthquakes are on.
_centres: dict[str, tuple[float, float]] = {}
_counties_by_state: dict[str, list[AreaCounty]] = {}


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=_TIMEOUT, headers=_HEADERS, follow_redirects=True)


async def _get_json(client: httpx.AsyncClient, url: str, **params: str) -> Any:
    response = await client.get(url, params=params or None)
    response.raise_for_status()
    return response.json()


async def list_counties(state: str) -> list[AreaCounty]:
    """The counties of a state, by name."""
    if state not in _counties_by_state:
        async with _client() as client:
            body = await _get_json(client, f"{NWS}/zones", type="county", area=state)
        found = {
            str(feature["properties"]["id"]): str(feature["properties"]["name"])
            for feature in body["features"]
        }
        _counties_by_state[state] = sorted(
            (AreaCounty(id=key, name=name) for key, name in found.items()), key=lambda c: c.name
        )
    return _counties_by_state[state]


def _same_code(county_id: str) -> str:
    """NCC119 -> 037119, the county code every alert lists."""
    return f"0{STATE_FIPS.get(county_id[:2], '00')}{county_id[3:]}"


def _until(when: str | None, now: int) -> tuple[str, int | None]:
    """ " until 8:45 PM" in the time zone the alert was written in, and the time itself."""
    try:
        ends = datetime.fromisoformat(when or "")
    except ValueError:
        return "", None
    clock = f"{ends.hour % 12 or 12}:{ends.minute:02d} {'AM' if ends.hour < 12 else 'PM'}"
    today = datetime.fromtimestamp(now, ends.tzinfo).date()
    day = "" if ends.date() == today else f"{ends.strftime('%a')} "
    return f" until {day}{clock}", int(ends.timestamp())


def _wanted(event: str, settings: AreaAlertSettings) -> bool:
    if event in _IGNORED:
        return False
    if event in EMERGENCIES:
        return settings.emergencies
    if settings.weather == "off":
        return False
    if event.endswith("Warning"):
        return True
    if event.endswith("Watch"):
        return settings.weather in ("watches", "all")
    return settings.weather == "all"


def _event_key(properties: dict) -> str | None:
    """The part of the VTEC code that stays the same over an event's life."""
    for vtec in (properties.get("parameters") or {}).get("VTEC") or []:
        # /O.CON.KMTR.CW.Y.0025.261222T0700Z-261222T1700Z/
        parts = vtec.strip("/").split(".")
        if len(parts) >= 7:
            return f"nws:{'.'.join(parts[2:6])}"
    return None


def read_weather_alerts(
    features: list[dict], settings: AreaAlertSettings, known: set[str], now: int
) -> list[AreaAlert]:
    """New alerts for the chosen counties. ``known`` holds the keys already handled.

    An update to one of those comes back with no text: only to be remembered.
    """
    codes = {_same_code(county.id): county for county in settings.counties}
    ids = {county.id: county for county in settings.counties}
    found: dict[str, AreaAlert] = {}
    names: dict[str, list[str]] = {}
    details: dict[str, str] = {}
    untils: dict[str, str] = {}
    repeats: list[AreaAlert] = []
    for feature in features:
        properties = feature.get("properties") or {}
        event = str(properties.get("event") or "")
        if (
            properties.get("status") != "Actual"
            or properties.get("messageType") == "Cancel"
            or not _wanted(event, settings)
        ):
            continue
        geocode = properties.get("geocode") or {}
        places = [codes[c].name for c in geocode.get("SAME") or [] if c in codes]
        places += [ids[c].name for c in geocode.get("UGC") or [] if c in ids]
        if not places:
            continue
        until, ends = _until(properties.get("ends") or properties.get("expires"), now)
        if ends is not None and ends <= now:
            continue

        own = f"nws:{properties.get('id')}"
        earlier = [f"nws:{r.get('identifier')}" for r in properties.get("references") or []]
        key = _event_key(properties) or next((k for k in earlier if k in known), own)
        parameters = properties.get("parameters") or {}
        threats = {
            str(threat).upper()
            for name, values in parameters.items()
            if name.endswith("DamageThreat")
            for threat in values
        }
        grave = bool(threats & _GRAVE)
        if grave:
            key += ":grave"
        if key in known:
            if own not in known and key in earlier:
                # The next update may refer to this one alone.
                repeats.append(
                    AreaAlert(own, event, "", urgent=False, issued_at=now, expires_at=ends)
                )
            continue
        try:
            issued = int(datetime.fromisoformat(properties["sent"]).timestamp())
        except (KeyError, TypeError, ValueError):
            issued = now
        alert = found.get(key)
        if alert is None:
            found[key] = AreaAlert(
                key=key,
                title=f"{event} (most severe)" if grave else event,
                text="",
                urgent=event in URGENT,
                issued_at=issued,
                expires_at=ends,
            )
            names[key] = []
            untils[key] = until
            if event in EMERGENCIES:
                headline = (parameters.get("NWSheadline") or [None])[0]
                details[key] = " ".join(
                    str(properties.get("description") or headline or "").split()
                )
        names[key] += [place for place in places if place not in names[key]]

    for key, alert in found.items():
        shown = ", ".join(names[key][:3])
        more = len(names[key]) - 3
        alert.text = f"⚠️ {alert.title}: {shown}{f' +{more}' if more > 0 else ''}{untils[key]}."
        if details.get(key):
            alert.text += f" {details[key][:600]}"
    return [*found.values(), *repeats]


def _distance_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lon1, lat2, lon2 = map(math.radians, (*a, *b))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    )
    return 12742 * math.asin(math.sqrt(h))


async def _centre(client: httpx.AsyncClient, county: AreaCounty) -> tuple[float, float]:
    if county.id not in _centres:
        body = await _get_json(client, f"{NWS}/zones/county/{county.id}")
        points: list[tuple[float, float]] = []

        def collect(part: Any) -> None:
            if part and isinstance(part[0], (int, float)):
                points.append((part[1], part[0]))
            else:
                for child in part:
                    collect(child)

        geometry = body["geometry"]
        collect(geometry.get("coordinates") or [g["coordinates"] for g in geometry["geometries"]])
        lats, lons = [p[0] for p in points], [p[1] for p in points]
        _centres[county.id] = ((min(lats) + max(lats)) / 2, (min(lons) + max(lons)) / 2)
    return _centres[county.id]


def read_earthquakes(
    features: list[dict], centres: list[tuple[float, float]], minimum: float, now: int
) -> list[AreaAlert]:
    alerts = []
    for feature in features:
        properties = feature.get("properties") or {}
        magnitude = properties.get("mag")
        at = int((properties.get("time") or 0) / 1000)
        if magnitude is None or magnitude < minimum or now - at > QUAKE_MAX_AGE_SECONDS:
            continue
        lon, lat = feature["geometry"]["coordinates"][:2]
        if not any(_distance_km((lat, lon), centre) <= QUAKE_RADIUS_KM for centre in centres):
            continue
        alerts.append(
            AreaAlert(
                key=f"usgs:{feature['id']}",
                title="Earthquake",
                text=f"⚠️ Earthquake M{magnitude:.1f}, {properties.get('place') or 'nearby'}.",
                urgent=True,
                issued_at=at,
                expires_at=at + QUAKE_MAX_AGE_SECONDS,
            )
        )
    return alerts


def read_space_weather(scales: dict, now: int) -> list[AreaAlert]:
    """A strong storm, once a day for each kind and level."""
    current = scales.get("0") or {}
    kinds = {
        "G": ("Geomagnetic storm", "Long-distance radio and GPS may be unreliable."),
        "R": ("Radio blackout", "HF radio may fade on the sunlit side of the Earth."),
    }
    alerts = []
    for letter, (title, effect) in kinds.items():
        scale = current.get(letter) or {}
        try:
            level = int(scale.get("Scale") or 0)
        except (TypeError, ValueError):
            continue
        if level < SPACE_WEATHER_LEVEL:
            continue
        alerts.append(
            AreaAlert(
                key=f"swpc:{letter}{level}:{current.get('DateStamp')}",
                title=title,
                text=f"⚠️ {title} {letter}{level} ({scale.get('Text') or 'strong'}). {effect}",
                urgent=False,
                issued_at=now,
                expires_at=now + 3600,
            )
        )
    return alerts


def fit(text: str, limit: int) -> str:
    """Cut text to ``limit`` bytes, on a space where possible."""
    if len(text.encode()) <= limit:
        return text
    cut = text.encode()[: max(0, limit - 3)].decode(errors="ignore")
    return f"{cut.rsplit(' ', 1)[0] if ' ' in cut else cut}…"


async def notify_user(alert: AreaAlert) -> None:
    from app.fanout.manager import fanout_manager
    from app.push.manager import push_manager

    await push_manager.send_alert(alert.title, alert.text, urgent=alert.urgent)
    await fanout_manager.broadcast_alert(
        {"message": alert.text, "level": "info", "can_wait": not alert.urgent}
    )


async def send_to_channel(channel_key: str, text: str) -> None:
    from app.models import SendChannelMessageRequest
    from app.routers.messages import current_radio_name, send_channel_message
    from app.services.message_send import max_text_bytes

    limit = max_text_bytes(current_radio_name() or "")
    await send_channel_message(
        SendChannelMessageRequest(channel_key=channel_key, text=fit(text, limit))
    )


class AreaAlertMonitor:
    def __init__(self) -> None:
        self._task: asyncio.Task | None = None
        self._space_weather_at = 0
        self.last_ok: int | None = None
        self.error: str | None = None

    async def _collect(self, settings: AreaAlertSettings, now: int) -> list[AreaAlert]:
        """New alerts from every source. One that fails does not stop the others."""
        known = await AreaAlertRepository.get_keys()
        found: list[AreaAlert] = []
        failed: list[str] = []
        async with _client() as client:
            if settings.counties and (settings.weather != "off" or settings.emergencies):
                try:
                    states = sorted({county.id[:2] for county in settings.counties})
                    body = await _get_json(
                        client, f"{NWS}/alerts/active", status="actual", area=",".join(states)
                    )
                    found += read_weather_alerts(body["features"], settings, known, now)
                except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
                    logger.warning("Weather alerts could not be read: %r", exc)
                    failed.append("National Weather Service")
            if settings.counties and settings.earthquake_magnitude:
                try:
                    centres = [await _centre(client, county) for county in settings.counties]
                    body = await _get_json(client, USGS_FEED)
                    found += read_earthquakes(
                        body["features"], centres, settings.earthquake_magnitude, now
                    )
                except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
                    logger.warning("Earthquakes could not be read: %r", exc)
                    failed.append("USGS")
            if settings.space_weather and (
                now - self._space_weather_at >= SPACE_WEATHER_INTERVAL_SECONDS
            ):
                self._space_weather_at = now
                try:
                    found += read_space_weather(await _get_json(client, SPACE_WEATHER_FEED), now)
                except (httpx.HTTPError, ValueError, AttributeError, TypeError) as exc:
                    logger.warning("Space weather could not be read: %r", exc)
                    failed.append("NOAA space weather")
        self.error = f"Could not reach {', '.join(failed)}" if failed else None
        if not failed:
            self.last_ok = now
        return [alert for alert in found if alert.key not in known]

    async def check_once(self, now: int | None = None) -> None:
        now = int(time.time()) if now is None else now
        settings = (await AppSettingsRepository.get()).area_alerts
        if not settings.enabled:
            self.last_ok = self.error = None
            return
        for alert in await self._collect(settings, now):
            # Already in force when this was turned on: known, not announced.
            fresh = bool(alert.text) and alert.issued_at >= settings.since
            wait = fresh and settings.channel_key is not None
            # Recorded first: an alert must not repeat every minute if sending fails.
            await AreaAlertRepository.add(alert, now, announced=fresh, for_channel=wait)
            if fresh and settings.notify_me:
                try:
                    await notify_user(alert)
                except Exception:
                    logger.exception("Could not send an area alert notification")
        if settings.channel_key:
            await self._send_waiting(settings.channel_key, now)
        await AreaAlertRepository.prune(now - KEPT_SECONDS)

    async def _send_waiting(self, channel_key: str, now: int) -> None:
        for waiting in await AreaAlertRepository.get_waiting():
            expired = waiting.expires_at is not None and waiting.expires_at <= now
            if expired or now - waiting.found_at > CHANNEL_WAIT_SECONDS:
                await AreaAlertRepository.set_channel_state(waiting.key, "missed")
                continue
            most = MAX_URGENT_CHANNEL_PER_HOUR if waiting.urgent else MAX_CHANNEL_PER_HOUR
            if await AreaAlertRepository.count_sent_since(now - 3600) >= most:
                await AreaAlertRepository.set_channel_state(waiting.key, "limited")
                continue
            try:
                await send_to_channel(channel_key, waiting.text)
            except Exception as exc:  # radio away or channel gone: try again next time
                if not may_have_been_sent(exc):
                    logger.info("Area alert not sent to the channel yet: %s", exc)
                    return
                logger.warning("Area alert may not have reached the channel: %s", exc)
                await AreaAlertRepository.set_channel_state(waiting.key, "unconfirmed", at=now)
                continue
            await AreaAlertRepository.set_channel_state(waiting.key, "sent", at=now)

    async def _loop(self) -> None:
        await asyncio.sleep(STARTUP_DELAY_SECONDS)
        while True:
            try:
                await self.check_once()
            except Exception:
                logger.exception("Area alert check failed")
            await asyncio.sleep(CHECK_INTERVAL_SECONDS)

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self._task is None:
            return
        self._task.cancel()
        try:
            await self._task
        except asyncio.CancelledError:
            pass
        self._task = None


area_alert_monitor = AreaAlertMonitor()
