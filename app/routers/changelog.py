"""The project changelog, for the in-app "What's new" view."""

import re
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter
from pydantic import BaseModel, Field

router = APIRouter(prefix="/changelog", tags=["changelog"])

CHANGELOG_PATH = Path(__file__).resolve().parents[2] / "CHANGELOG.md"
MAX_ENTRIES = 30
_HEADING = re.compile(r"^## \[(?P<version>[^\]]+)\](?:\s*-\s*(?P<date>\S+))?\s*$")


class ChangelogEntry(BaseModel):
    version: str
    date: str | None = None
    body: str = Field(description="The entry's Markdown, without its heading")


class ChangelogResponse(BaseModel):
    entries: list[ChangelogEntry] = Field(description="Newest first")


def parse_changelog(text: str, limit: int = MAX_ENTRIES) -> list[ChangelogEntry]:
    entries: list[ChangelogEntry] = []
    current: dict | None = None
    lines: list[str] = []
    for line in text.splitlines():
        match = _HEADING.match(line)
        if match:
            if current is not None:
                entries.append(ChangelogEntry(**current, body="\n".join(lines).strip()))
                if len(entries) >= limit:
                    return entries
            current = {"version": match["version"], "date": match["date"]}
            lines = []
        elif current is not None:
            lines.append(line)
    if current is not None and len(entries) < limit:
        entries.append(ChangelogEntry(**current, body="\n".join(lines).strip()))
    return entries


@lru_cache(maxsize=1)
def _load() -> list[ChangelogEntry]:
    try:
        return parse_changelog(CHANGELOG_PATH.read_text(encoding="utf-8"))
    except OSError:
        return []


@router.get("", response_model=ChangelogResponse)
async def get_changelog() -> ChangelogResponse:
    """Recent changelog entries, newest first. Empty if the file is not shipped."""
    return ChangelogResponse(entries=_load())
