"""Area alerts: pick counties, see what was found, and try it out."""

import httpx
from fastapi import APIRouter, HTTPException, Query

from app.models import AreaAlertStatus, AreaCounty
from app.repository import AppSettingsRepository, AreaAlertRepository
from app.repository.area_alerts import AreaAlert
from app.services.area_alerts import (
    STATE_FIPS,
    area_alert_monitor,
    list_counties,
    notify_user,
    send_to_channel,
)

router = APIRouter(prefix="/area-alerts", tags=["area-alerts"])

TEST_TEXT = "TEST: this is a test of RemoteTerm area alerts. No action needed."


@router.get("", response_model=AreaAlertStatus)
async def get_status(limit: int = Query(default=20, ge=1, le=100)) -> AreaAlertStatus:
    return AreaAlertStatus(
        last_ok=area_alert_monitor.last_ok,
        error=area_alert_monitor.error,
        recent=await AreaAlertRepository.get_recent(limit),
    )


@router.get("/counties", response_model=list[AreaCounty])
async def get_counties(state: str = Query(pattern="^[A-Z]{2}$")) -> list[AreaCounty]:
    if state not in STATE_FIPS:
        raise HTTPException(status_code=404, detail="Unknown state")
    try:
        return await list_counties(state)
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        raise HTTPException(
            status_code=502, detail="Could not reach the National Weather Service"
        ) from exc


@router.post("/test")
async def send_test(target: str = Query(pattern="^(me|channel)$")) -> dict[str, str]:
    """Send a message marked TEST to the user's notifications, or to the chosen channel."""
    if target == "me":
        await notify_user(
            AreaAlert(key="test", title="Test alert", text=TEST_TEXT, urgent=True, issued_at=0)
        )
        return {"status": "ok"}
    channel_key = (await AppSettingsRepository.get()).area_alerts.channel_key
    if not channel_key:
        raise HTTPException(status_code=400, detail="No channel is chosen for alerts")
    await send_to_channel(channel_key, TEST_TEXT)
    return {"status": "ok"}
