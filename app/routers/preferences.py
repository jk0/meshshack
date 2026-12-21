"""Web app display preferences, kept on the server so every browser shares them.

The web app mirrors these into each browser's storage when it loads, and
sends a change here as soon as it is made. A change is pushed to other open
tabs as a ``preferences`` event.
"""

import re

from fastapi import APIRouter, HTTPException
from pydantic import RootModel

from app.repository import UiPreferenceRepository
from app.websocket import broadcast_event

router = APIRouter(prefix="/preferences", tags=["preferences"])

MAX_KEYS = 500
MAX_VALUE_CHARS = 64 * 1024
_KEY = re.compile(r"^[A-Za-z0-9_.:-]{1,120}$")


class PreferenceValues(RootModel[dict[str, str | None]]):
    """Preference values by key; null for a cleared preference."""


@router.get("", response_model=PreferenceValues)
async def get_preferences() -> PreferenceValues:
    return PreferenceValues(await UiPreferenceRepository.get_all())


@router.put("", response_model=PreferenceValues)
async def put_preferences(body: PreferenceValues) -> PreferenceValues:
    """Store some preferences (null clears one) and tell the other open tabs."""
    values = body.root
    if not values:
        return PreferenceValues({})
    for key, value in values.items():
        if not _KEY.match(key):
            raise HTTPException(status_code=400, detail=f"Bad preference key: {key[:40]}")
        if value is not None and len(value) > MAX_VALUE_CHARS:
            raise HTTPException(status_code=413, detail=f"Preference {key} is too large")

    existing = await UiPreferenceRepository.get_all()
    if len(existing.keys() | values.keys()) > MAX_KEYS:
        raise HTTPException(status_code=413, detail="Too many preferences")

    changed = {k: v for k, v in values.items() if k not in existing or existing[k] != v}
    if changed:
        await UiPreferenceRepository.set_many(changed)
        broadcast_event("preferences", changed, realtime=False)
    return PreferenceValues(changed)
