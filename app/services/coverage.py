"""How well this radio hears each node: fewest hops, and signal when heard direct.

Built from stored data only: advert routes (contact_advert_paths) give the
fewest hops a node's adverts took to reach us; messages heard with no
repeater in between give that node's own signal-to-noise ratio here.
"""

import json
import time
from dataclasses import dataclass

from app.repository import ContactAdvertPathRepository, MessageRepository

DEFAULT_DAYS = 7


@dataclass
class NodeCoverage:
    public_key: str
    min_hops: int | None = None
    adverts_heard: int = 0
    last_heard: int | None = None
    direct_snr: float | None = None
    """Best SNR (dB) of messages heard straight from the node, no repeaters."""


async def compute_coverage(days: int = DEFAULT_DAYS, now: int | None = None) -> list[NodeCoverage]:
    since = (int(time.time()) if now is None else now) - days * 86400
    nodes: dict[str, NodeCoverage] = {}

    for key, min_hops, heard, last in await ContactAdvertPathRepository.get_min_hops_since(since):
        nodes[key.lower()] = NodeCoverage(
            public_key=key.lower(), min_hops=min_hops, adverts_heard=heard, last_heard=last
        )

    for key, paths_json in await MessageRepository.get_incoming_sender_paths(since):
        try:
            paths = json.loads(paths_json)
        except (TypeError, ValueError):
            continue
        for path in paths if isinstance(paths, list) else []:
            if not isinstance(path, dict):
                continue
            hops = path.get("path_len")
            if hops is None:
                hops = len(path.get("path") or "") // 2
            node = nodes.setdefault(key.lower(), NodeCoverage(public_key=key.lower()))
            if node.min_hops is None or hops < node.min_hops:
                node.min_hops = hops
            snr = path.get("snr")
            if hops == 0 and isinstance(snr, (int, float)):
                node.direct_snr = snr if node.direct_snr is None else max(node.direct_snr, snr)
            received = path.get("received_at")
            if isinstance(received, int) and (
                node.last_heard is None or received > node.last_heard
            ):
                node.last_heard = received

    return list(nodes.values())
