import math
import time

from fastapi import APIRouter, HTTPException, Query

from app.models import (
    ChannelActivityResponse,
    ChannelSender,
    CoverageResponse,
    HeardChannels,
    HeardDirectEntry,
    HeardDirectResponse,
    LongestRangeEntry,
    LongestRangeResponse,
    MeshReport,
    MessagePath,
    MostHopsResponse,
    NodeCoverageEntry,
    RelayHistoryDay,
    RepeaterHealthResponse,
    RepeaterRelayHealthEntry,
    RepeaterRelayHistoryResponse,
    StatisticsResponse,
)
from app.repository import AppSettingsRepository, MessageRepository, StatisticsRepository
from app.routers.channels import _normalize_bulk_hashtag_name
from app.services.coverage import DEFAULT_DAYS as DEFAULT_COVERAGE_DAYS
from app.services.coverage import compute_coverage
from app.services.digest import compute_report, send_digest
from app.services.heard_channels import heard_channel_finder
from app.services.radio_runtime import radio_runtime as radio_manager
from app.services.radio_stats import get_noise_floor_history
from app.services.repeater_health import (
    BASELINE_SECONDS,
    RECENT_SECONDS,
    compute_repeater_health,
    compute_repeater_relay_history,
)

# A longer average link means a wrong location, not a record.
MAX_KM_PER_LINK = 500

router = APIRouter(prefix="/statistics", tags=["statistics"])


@router.get("", response_model=StatisticsResponse)
async def get_statistics() -> StatisticsResponse:
    data = await StatisticsRepository.get_all()
    data["noise_floor_24h"] = get_noise_floor_history()
    return StatisticsResponse(**data)


@router.get("/channels-heard", response_model=HeardChannels)
async def get_channels_heard() -> HeardChannels:
    """Open and hashtag channels heard in the last week, added here or not."""
    return await heard_channel_finder.get()


@router.post("/channels-heard/try")
async def try_channel_name(name: str = Query(min_length=1, max_length=40)) -> dict[str, str | int]:
    """See whether a hashtag channel name opens packets that have no name yet."""
    hashtag = _normalize_bulk_hashtag_name(name)
    if hashtag is None:
        raise HTTPException(status_code=422, detail="Not a hashtag channel name")
    return {"name": hashtag, "packets": await heard_channel_finder.try_name(hashtag)}


@router.get("/repeater-health", response_model=RepeaterHealthResponse)
async def get_repeater_health() -> RepeaterHealthResponse:
    """Per-repeater share of recent channel traffic against its usual share.

    Computed from stored message paths only; sends nothing over the radio.
    """
    entries = await compute_repeater_health()
    return RepeaterHealthResponse(
        recent_hours=RECENT_SECONDS // 3600,
        baseline_days=BASELINE_SECONDS // 86400,
        repeaters=[
            RepeaterRelayHealthEntry(
                prefix=e.prefix,
                name=e.name,
                public_key=e.public_key,
                recent_count=e.recent_count,
                recent_total=e.recent_total,
                baseline_count=e.baseline_count,
                baseline_total=e.baseline_total,
                last_relayed_at=e.last_relayed_at,
                status=e.status,
            )
            for e in entries
        ],
    )


@router.get("/repeater-health/history", response_model=RepeaterRelayHistoryResponse)
async def get_repeater_relay_history(
    prefix: str = Query(min_length=2, max_length=64, pattern="^[0-9a-fA-F]+$"),
    public_key: str | None = Query(default=None, min_length=64, max_length=64),
    days: int = Query(default=14, ge=1, le=60),
) -> RepeaterRelayHistoryResponse:
    """One repeater's daily share of channel traffic, for a trend graph."""
    windows = await compute_repeater_relay_history(public_key=public_key, prefix=prefix, days=days)
    return RepeaterRelayHistoryResponse(
        days=[RelayHistoryDay(start=w.start, count=w.count, total=w.total) for w in windows]
    )


def _distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _has_location(lat: float | None, lon: float | None) -> bool:
    return lat is not None and lon is not None and not (lat == 0 and lon == 0)


def _my_location() -> tuple[float | None, float | None]:
    info = (radio_manager.meshcore.self_info or {}) if radio_manager.meshcore else {}
    return info.get("adv_lat"), info.get("adv_lon")


@router.get("/report", response_model=MeshReport)
async def get_report(days: int = Query(default=7, ge=1, le=30)) -> MeshReport:
    """What changed on the mesh, from stored data: messages, new and lost nodes, routes."""
    return await compute_report(days)


@router.post("/report/send")
async def send_report(days: int = Query(default=7, ge=1, le=30)) -> dict[str, str]:
    """Send the digest notification now, whatever its schedule."""
    await send_digest(days)
    return {"status": "ok"}


@router.get("/heard-direct", response_model=HeardDirectResponse)
async def get_heard_direct(days: int = Query(default=7, ge=1, le=90)) -> HeardDirectResponse:
    """Nodes this radio heard advertise directly (no repeater between), most recent first."""
    rows = await StatisticsRepository.get_heard_direct(int(time.time()) - days * 86400)
    snr_by_key = {
        node.public_key: node.direct_snr
        for node in await compute_coverage(days)
        if node.direct_snr is not None
    }
    my_lat, my_lon = _my_location()
    nodes = []
    for row in rows:
        distance = None
        if (
            my_lat is not None
            and my_lon is not None
            and _has_location(my_lat, my_lon)
            and _has_location(row["lat"], row["lon"])
        ):
            distance = round(_distance_km(my_lat, my_lon, row["lat"], row["lon"]), 1)
        nodes.append(
            HeardDirectEntry(
                public_key=row["public_key"],
                name=row["name"],
                type=row["type"],
                last_heard=row["last_heard"],
                first_heard=row["first_heard"],
                heard_count=row["heard_count"],
                distance_km=distance,
                direct_snr=snr_by_key.get(row["public_key"].lower()),
            )
        )
    return HeardDirectResponse(days=days, nodes=nodes)


@router.get("/most-hops", response_model=MostHopsResponse)
async def get_most_hops(
    days: int = Query(default=0, ge=0, le=365, description="0 = everything stored"),
    limit: int = Query(default=10, ge=1, le=50),
) -> MostHopsResponse:
    """The messages that took the most hops to reach this radio, one per sender."""
    settings = await AppSettingsRepository.get()
    entries = await MessageRepository.get_most_hops(
        int(time.time()) - days * 86400 if days else 0,
        limit,
        blocked_keys=settings.blocked_keys,
        blocked_names=settings.blocked_names,
    )
    return MostHopsResponse(days=days, entries=entries)


@router.get("/longest-range", response_model=LongestRangeResponse)
async def get_longest_range(
    days: int = Query(default=0, ge=0, le=365, description="0 = everything stored"),
    limit: int = Query(default=10, ge=1, le=50),
) -> LongestRangeResponse:
    """Fixed nodes heard from far away over few hops: the longest average link first."""
    my_lat, my_lon = _my_location()
    if my_lat is None or my_lon is None or not _has_location(my_lat, my_lon):
        return LongestRangeResponse(days=days, located=False, entries=[])
    settings = await AppSettingsRepository.get()
    blocked_keys = {key.lower() for key in settings.blocked_keys}
    entries = []
    for row in await StatisticsRepository.get_shortest_routes(
        int(time.time()) - days * 86400 if days else 0
    ):
        if row["public_key"].lower() in blocked_keys or row["name"] in settings.blocked_names:
            continue
        distance = _distance_km(my_lat, my_lon, row["lat"], row["lon"])
        per_link = distance / (row["path_len"] + 1)
        if per_link > MAX_KM_PER_LINK:
            continue
        entries.append(
            LongestRangeEntry(
                public_key=row["public_key"],
                name=row["name"],
                hops=row["path_len"],
                distance_km=round(distance, 1),
                km_per_link=round(per_link, 1),
                path=MessagePath(
                    path=row["path_hex"], path_len=row["path_len"], received_at=row["last_seen"]
                ),
            )
        )
    entries.sort(key=lambda e: e.km_per_link, reverse=True)
    return LongestRangeResponse(days=days, located=True, entries=entries[:limit])


@router.get("/channel/{channel_key}", response_model=ChannelActivityResponse)
async def get_channel_activity(
    channel_key: str,
    days: int = Query(default=30, ge=1, le=365),
    tz_offset_minutes: int = Query(default=0, ge=-14 * 60, le=14 * 60),
) -> ChannelActivityResponse:
    """When a channel is busy (by the viewer's local hour) and who posts most."""
    data = await StatisticsRepository.get_channel_activity(
        channel_key, int(time.time()) - days * 86400, tz_offset_minutes
    )
    return ChannelActivityResponse(
        days=days,
        total=data["total"],
        by_hour=data["by_hour"],
        top_senders=[ChannelSender(**s) for s in data["top_senders"]],
    )


@router.get("/coverage", response_model=CoverageResponse)
async def get_coverage(
    days: int = Query(default=DEFAULT_COVERAGE_DAYS, ge=1, le=90),
) -> CoverageResponse:
    """Per node: fewest hops to reach this radio, and SNR when heard direct.

    Computed from stored advert routes and message paths; sends nothing.
    """
    entries = await compute_coverage(days)
    return CoverageResponse(
        days=days,
        nodes=[
            NodeCoverageEntry(
                public_key=e.public_key,
                min_hops=e.min_hops,
                adverts_heard=e.adverts_heard,
                last_heard=e.last_heard,
                direct_snr=e.direct_snr,
            )
            for e in entries
        ],
    )
