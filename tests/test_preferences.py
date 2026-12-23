"""Web app preferences kept on the server."""

import pytest
from fastapi import HTTPException

from app.repository import UiPreferenceRepository
from app.routers import preferences
from app.routers.preferences import PreferenceValues, get_preferences, put_preferences


@pytest.fixture
def sent(monkeypatch):
    events: list[tuple[str, dict]] = []
    monkeypatch.setattr(
        preferences, "broadcast_event", lambda kind, data, **kw: events.append((kind, data))
    )
    return events


async def test_starts_empty(test_db):
    assert (await get_preferences()).root == {}


async def test_stores_values_and_cleared_ones_and_tells_other_tabs(test_db, sent):
    changed = await put_preferences(
        PreferenceValues({"meshshack-sortOrder": "alpha", "meshshack-render-rich-payloads": "true"})
    )
    assert changed.root == {
        "meshshack-sortOrder": "alpha",
        "meshshack-render-rich-payloads": "true",
    }

    await put_preferences(PreferenceValues({"meshshack-render-rich-payloads": None}))

    assert (await get_preferences()).root == {
        "meshshack-sortOrder": "alpha",
        "meshshack-render-rich-payloads": None,
    }
    assert sent == [
        ("preferences", {"meshshack-sortOrder": "alpha", "meshshack-render-rich-payloads": "true"}),
        ("preferences", {"meshshack-render-rich-payloads": None}),
    ]


async def test_an_unchanged_value_is_not_stored_or_sent_again(test_db, sent):
    await put_preferences(PreferenceValues({"meshshack-sortOrder": "alpha"}))

    changed = await put_preferences(
        PreferenceValues({"meshshack-sortOrder": "alpha", "meshshack-font-scale": "110"})
    )

    assert changed.root == {"meshshack-font-scale": "110"}
    assert sent[-1] == ("preferences", {"meshshack-font-scale": "110"})
    assert len(sent) == 2


async def test_nothing_to_store(test_db, sent):
    assert (await put_preferences(PreferenceValues({}))).root == {}
    assert sent == []


@pytest.mark.parametrize("key", ["", "has space", "slash/key", "x" * 121, "ünï"])
async def test_rejects_odd_keys(test_db, sent, key):
    with pytest.raises(HTTPException) as err:
        await put_preferences(PreferenceValues({key: "1"}))
    assert err.value.status_code == 400
    assert await UiPreferenceRepository.get_all() == {}


async def test_rejects_a_value_that_is_too_large(test_db, sent):
    with pytest.raises(HTTPException) as err:
        await put_preferences(PreferenceValues({"k": "x" * (preferences.MAX_VALUE_CHARS + 1)}))
    assert err.value.status_code == 413


async def test_rejects_too_many_keys(test_db, sent, monkeypatch):
    monkeypatch.setattr(preferences, "MAX_KEYS", 2)
    await put_preferences(PreferenceValues({"a": "1", "b": "1"}))

    with pytest.raises(HTTPException) as err:
        await put_preferences(PreferenceValues({"c": "1"}))
    assert err.value.status_code == 413

    # Changing existing keys is still fine.
    assert (await put_preferences(PreferenceValues({"a": "2"}))).root == {"a": "2"}
