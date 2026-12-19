"""GET /api/statistics/coverage: fewest hops per node, and SNR when heard direct."""

import pytest

from app.models import ContactUpsert
from app.repository import ContactAdvertPathRepository, ContactRepository, MessageRepository
from app.services.coverage import compute_coverage

NOW = 2_000_000
NEAR = "aa" * 32
FAR = "bb" * 32


@pytest.mark.asyncio
async def test_hops_from_adverts_and_direct_snr_from_messages(test_db):
    for key, name in ((NEAR, "Near"), (FAR, "Far")):
        await ContactRepository.upsert(ContactUpsert(public_key=key, name=name, type=1))
    await ContactAdvertPathRepository.record_observation(NEAR, "11", NOW - 500, hop_count=1)
    await ContactAdvertPathRepository.record_observation(FAR, "112233", NOW - 400, hop_count=3)
    await ContactAdvertPathRepository.record_observation(FAR, "11", NOW - 30 * 86400, hop_count=1)

    # NEAR also heard direct in DMs: the best SNR wins.
    for i, snr in enumerate((4.5, 9.25)):
        await MessageRepository.create(
            msg_type="PRIV",
            text=f"hi {i}",
            conversation_key=NEAR,
            sender_timestamp=NOW - 100 + i,
            received_at=NOW - 50,
            path="",
            path_len=0,
            snr=snr,
        )

    by_key = {n.public_key: n for n in await compute_coverage(7, now=NOW)}

    assert by_key[NEAR].min_hops == 0
    assert by_key[NEAR].direct_snr == 9.25
    assert by_key[NEAR].last_heard == NOW - 50
    assert by_key[FAR].min_hops == 3  # the 1-hop route is older than the window
    assert by_key[FAR].direct_snr is None


@pytest.mark.asyncio
async def test_endpoint_shape(test_db):
    from app.routers.statistics import get_coverage

    response = await get_coverage(days=7)
    assert response.days == 7
    assert response.nodes == []
