"""Whether a hostname is on the public internet.

Used when this server fetches a URL that a stranger, or a file host, named.
A name that also has a private address is refused. The caller connects to the
address returned here, so a later DNS answer cannot point the same name at
this network.
"""

import asyncio
import ipaddress
import socket

_IPV6_INTERNET = ipaddress.ip_network("2000::/3")


class NotPublic(Exception):
    """The host cannot be used. ``UnknownHost`` when it may just be a DNS failure."""

    def __init__(self, reason: str) -> None:
        self.reason = reason
        super().__init__(reason)


class UnknownHost(NotPublic):
    def __init__(self) -> None:
        super().__init__("unknown host")


def _acceptable(address: str) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    # Real IPv6 internet addresses are all in 2000::/3. Others can wrap a private
    # IPv4 address (::ffff:10.0.0.1, or 64:ff9b::10.0.0.1 behind NAT64).
    if ip.version == 6 and ip not in _IPV6_INTERNET:
        return False
    return bool(ip.is_global) and not ip.is_multicast


async def resolve_public_address(host: str, port: int) -> str:
    """One public address of ``host``, IPv4 if it has one. All it has must be public."""
    try:
        name = host.encode("idna").decode("ascii")
    except UnicodeError as exc:
        raise NotPublic("bad host") from exc
    try:
        literal = ipaddress.ip_address(name)
    except ValueError:
        literal = None
    if literal is not None:
        if not _acceptable(str(literal)):
            raise NotPublic("not a public address")
        return str(literal)

    try:
        found = await asyncio.get_running_loop().getaddrinfo(
            name, port, family=socket.AF_UNSPEC, type=socket.SOCK_STREAM
        )
    except (OSError, UnicodeError) as exc:
        raise UnknownHost() from exc
    addresses: list[str] = []
    for entry in found:
        address = str(entry[4][0])
        if address not in addresses:
            addresses.append(address)
    if not addresses:
        raise UnknownHost()
    if not all(_acceptable(address) for address in addresses):
        raise NotPublic("not a public address")
    # Many servers, containers above all, have no IPv6 route.
    return next((address for address in addresses if ":" not in address), addresses[0])
