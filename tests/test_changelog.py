"""GET /api/changelog feeds the in-app "What's new" view."""

import pytest

from app.routers.changelog import CHANGELOG_PATH, get_changelog, parse_changelog

SAMPLE = """# Changelog

## [3.30.0+jk0.2] - 2026-12-19

Fork release.

* Feature: one
* Bugfix: two

## [3.30.0] - 2026-12-05

* Upstream thing
"""


def test_parses_entries_newest_first():
    entries = parse_changelog(SAMPLE)
    assert [e.version for e in entries] == ["3.30.0+jk0.2", "3.30.0"]
    assert entries[0].date == "2026-12-19"
    assert entries[0].body == "Fork release.\n\n* Feature: one\n* Bugfix: two"
    assert entries[1].body == "* Upstream thing"


def test_limit():
    assert len(parse_changelog(SAMPLE, limit=1)) == 1


@pytest.mark.asyncio
async def test_serves_the_shipped_changelog():
    assert CHANGELOG_PATH.exists()
    entries = (await get_changelog()).entries
    assert entries, "CHANGELOG.md should parse"
    assert entries[0].version  # newest first
