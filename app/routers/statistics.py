from fastapi import APIRouter

from app.models import RepeaterHealthResponse, RepeaterRelayHealthEntry, StatisticsResponse
from app.repository import StatisticsRepository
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
