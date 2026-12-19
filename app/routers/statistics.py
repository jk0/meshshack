from fastapi import APIRouter, Query

from app.models import (
    CoverageResponse,
    NodeCoverageEntry,
    RepeaterHealthResponse,
    RepeaterRelayHealthEntry,
    StatisticsResponse,
)
from app.repository import StatisticsRepository
from app.services.coverage import DEFAULT_DAYS as DEFAULT_COVERAGE_DAYS
from app.services.coverage import compute_coverage
from app.services.radio_stats import get_noise_floor_history
from app.services.repeater_health import (
    BASELINE_SECONDS,
    RECENT_SECONDS,
    compute_repeater_health,
)

router = APIRouter(prefix="/statistics", tags=["statistics"])


@router.get("", response_model=StatisticsResponse)
async def get_statistics() -> StatisticsResponse:
    data = await StatisticsRepository.get_all()
    data["noise_floor_24h"] = get_noise_floor_history()
    return StatisticsResponse(**data)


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
