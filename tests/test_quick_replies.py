"""Quick replies: cleaned on save and stored as a list."""

import pytest
from fastapi import HTTPException

from app.routers.settings import MAX_QUICK_REPLY_LENGTH, clean_quick_replies


def test_cleaned_in_order():
    assert clean_quick_replies(["  Copy, thanks! ", "", "Checking in", "Copy, thanks!"]) == [
        "Copy, thanks!",
        "Checking in",
    ]
    with pytest.raises(HTTPException):
        clean_quick_replies(["x" * (MAX_QUICK_REPLY_LENGTH + 1)])


@pytest.mark.asyncio
async def test_saved_and_read_back(test_db):
    from app.repository import AppSettingsRepository

    assert (await AppSettingsRepository.get()).quick_replies == []
    assert (await AppSettingsRepository.get()).backup_keep == 7
    await AppSettingsRepository.update(quick_replies=["Checking in"], backup_keep=3)
    saved = await AppSettingsRepository.get()
    assert saved.quick_replies == ["Checking in"]
    assert saved.backup_keep == 3
