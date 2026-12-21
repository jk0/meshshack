"""Title and description of a web page linked in a message.

The server fetches the page, so the reader's browser never contacts a host a
stranger picked. That host does see this server's address, which is why the
web app only asks when the user turned link previews on.

Anyone on a channel can post a link, so it must not reach inside this network:
every hop is resolved here, refused unless its addresses are all public, and
connected to by that same address, so a second DNS answer cannot change it.
"""

import asyncio
import ipaddress
import logging
import socket
import time
from collections import OrderedDict
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

import httpx
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/link-preview", tags=["link-preview"])

MAX_PAGE_BYTES = 1024 * 1024
MAX_REDIRECTS = 4
TOTAL_SECONDS = 12
FAILED_FOR_SECONDS = 600
KEPT_FOR_SECONDS = 86400
MAX_CACHED = 1000
_TIMEOUT = httpx.Timeout(8.0, connect=5.0)
_HEADERS = {
    "User-Agent": "RemoteTerm (link preview)",
    "Accept": "text/html",
    # A small compressed page could unpack to a huge one.
    "Accept-Encoding": "identity",
}


class LinkPreview(BaseModel):
    url: str
    site: str
    title: str
    description: str | None = None


class _Refused(Exception):
    """This link is not one to fetch, or has nothing to show."""


_cache: OrderedDict[str, tuple[float, LinkPreview | None]] = OrderedDict()
_running: dict[str, asyncio.Task[LinkPreview | None]] = {}
_slots = asyncio.Semaphore(4)


async def _public_address(host: str, port: int) -> str:
    """An IPv4 address of ``host``, refused if any of them is not on the public internet."""
    try:
        found = await asyncio.get_running_loop().getaddrinfo(
            host, port, family=socket.AF_INET, type=socket.SOCK_STREAM
        )
    except (OSError, UnicodeError) as exc:
        raise _Refused("unknown host") from exc
    addresses = [str(entry[4][0]) for entry in found]
    for address in addresses:
        ip = ipaddress.ip_address(address)
        if not ip.is_global or ip.is_multicast:
            raise _Refused("not a public address")
    if not addresses:
        raise _Refused("unknown host")
    return addresses[0]


async def _fetch_page(client: httpx.AsyncClient, url: str) -> tuple[str, str]:
    """The final URL and the start of its HTML."""
    for _ in range(MAX_REDIRECTS + 1):
        try:
            parts = urlsplit(url)
            port = parts.port
        except ValueError as exc:
            raise _Refused("bad link") from exc
        default_port = {"http": 80, "https": 443}.get(parts.scheme)
        host = parts.hostname
        if not host or default_port is None or port not in (None, default_port):
            raise _Refused("not a web page")
        try:
            name = host.encode("idna").decode("ascii")
        except UnicodeError as exc:
            raise _Refused("bad host") from exc
        address = await _public_address(name, default_port)
        target = httpx.URL(url).copy_with(host=address, username="", password="", fragment=None)
        async with client.stream(
            "GET", target, headers={"Host": name}, extensions={"sni_hostname": name}
        ) as response:
            if response.is_redirect:
                url = urljoin(url, response.headers.get("location", ""))
                continue
            if response.status_code != 200 or "text/html" not in response.headers.get(
                "content-type", ""
            ):
                raise _Refused("not a web page")
            page = bytearray()
            async for chunk in response.aiter_raw():
                page += chunk
                if len(page) >= MAX_PAGE_BYTES:
                    break
            try:
                return url, page.decode(response.charset_encoding or "utf-8", errors="replace")
            except LookupError:
                return url, page.decode("utf-8", errors="replace")
    raise _Refused("too many redirects")


class _HeadParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.meta: dict[str, str] = {}
        self.title = ""
        self._in_title = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "meta":
            values = dict(attrs)
            name = (values.get("property") or values.get("name") or "").lower()
            if name and values.get("content"):
                self.meta.setdefault(name, values["content"] or "")
        elif tag == "title" and not self.title:
            self._in_title = True

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self._in_title = False

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title += data


def _clean(text: str | None, limit: int) -> str:
    joined = " ".join((text or "").split())
    return joined if len(joined) <= limit else f"{joined[: limit - 1].rstrip()}…"


def _read_page(url: str, page: str) -> LinkPreview:
    parser = _HeadParser()
    parser.feed(page)
    meta = parser.meta
    title = _clean(meta.get("og:title") or meta.get("twitter:title") or parser.title, 160)
    if not title:
        raise _Refused("no title")
    host = (urlsplit(url).hostname or "").removeprefix("www.")
    description = _clean(
        meta.get("og:description") or meta.get("twitter:description") or meta.get("description"),
        280,
    )
    # The host, not og:site_name: a page can call itself anything.
    return LinkPreview(url=url, site=host, title=title, description=description or None)


async def _load(url: str) -> LinkPreview | None:
    try:
        async with _slots, asyncio.timeout(TOTAL_SECONDS):
            # No proxy from the environment: it would connect on its own terms.
            async with httpx.AsyncClient(
                timeout=_TIMEOUT, headers=_HEADERS, trust_env=False
            ) as client:
                final_url, page = await _fetch_page(client, url)
        # Off the event loop: a large page would stall the radio.
        return await asyncio.to_thread(_read_page, final_url, page)
    except (_Refused, httpx.HTTPError, httpx.InvalidURL, TimeoutError) as exc:
        logger.debug("No link preview: %s", exc)
        return None


async def _load_and_keep(url: str) -> LinkPreview | None:
    preview = await _load(url)
    lifetime = KEPT_FOR_SECONDS if preview else FAILED_FOR_SECONDS
    _cache[url] = (time.monotonic() + lifetime, preview)
    _cache.move_to_end(url)
    while len(_cache) > MAX_CACHED:
        _cache.popitem(last=False)
    return preview


@router.get("", response_model=LinkPreview)
async def get_link_preview(url: str = Query(max_length=2000)) -> LinkPreview:
    """Title and description of a public web page."""
    expires, preview = _cache.get(url, (0.0, None))
    if expires <= time.monotonic():
        task = _running.get(url)
        if task is None:
            task = asyncio.create_task(_load_and_keep(url))
            _running[url] = task
            task.add_done_callback(lambda _: _running.pop(url, None))
        preview = await asyncio.shield(task)
    if preview is None:
        raise HTTPException(status_code=404, detail="No preview for this link")
    return preview
