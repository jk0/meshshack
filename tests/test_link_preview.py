"""Link previews: what they show, and that a link cannot reach inside the network."""

import asyncio
import socket

import httpx
import pytest
from fastapi import FastAPI

from app.repository import AppSettingsRepository, UiPreferenceRepository
from app.routers import link_preview

PAGE = """<html><head><title>Plain title</title>
<meta property="og:title" content="Net &amp; Notes">
<meta name="description" content="A   short
description"></head><body><title>svg</title></body></html>"""


@pytest.fixture
def web(monkeypatch, test_db):
    """Fake DNS and web: hosts -> address, urls -> response."""
    link_preview._cache.clear()
    hosts = {"example.com": "93.184.216.34"}
    pages: dict[str, httpx.Response] = {}
    requests: list[httpx.Request] = []

    async def getaddrinfo(self, host, port, **kwargs):
        if host not in hosts:
            raise socket.gaierror("unknown")
        return [(None, None, None, "", (a, port)) for a in hosts[host].split()]

    monkeypatch.setattr("asyncio.base_events.BaseEventLoop.getaddrinfo", getaddrinfo)

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return pages[f"{request.headers['host']}{request.url.path}"]

    real = httpx.AsyncClient
    monkeypatch.setattr(
        link_preview.httpx,
        "AsyncClient",
        lambda **kwargs: real(transport=httpx.MockTransport(handler), **kwargs),
    )
    app = FastAPI()
    app.include_router(link_preview.router, prefix="/api")
    client = real(transport=httpx.ASGITransport(app=app), base_url="http://test")

    async def get(url: str) -> httpx.Response:
        return await client.get("/api/link-preview", params={"url": url})

    yield get, hosts, pages, requests
    link_preview._cache.clear()


def _html(text: str) -> httpx.Response:
    async def body():
        yield text.encode()

    return httpx.Response(200, content=body(), headers={"content-type": "text/html"})


async def test_reads_title_and_description_once(web):
    get, _, pages, requests = web
    pages["example.com/a"] = _html(PAGE)

    first = await get("https://example.com/a")
    await get("https://example.com/a")

    assert first.json() == {
        "url": "https://example.com/a",
        "site": "example.com",
        "title": "Net & Notes",
        "description": "A short description",
    }
    assert len(requests) == 1
    # Connected to the address that was checked, under the site's own name.
    assert requests[0].url.host == "93.184.216.34"
    assert requests[0].extensions["sni_hostname"] == "example.com"


@pytest.mark.parametrize(
    "address",
    ["127.0.0.1", "10.0.0.5", "192.168.1.1", "169.254.169.254", "100.64.0.1", "8.8.8.8 10.0.0.1"],
)
async def test_refuses_private_addresses(web, address):
    get, hosts, _, requests = web
    hosts["inside.example"] = address
    assert (await get("http://inside.example/")).status_code == 404
    assert requests == []


async def test_uses_a_public_ipv6_address(web):
    get, hosts, pages, requests = web
    hosts["v6.example"] = "2606:4700:4700::1111"
    pages["v6.example/a"] = _html(PAGE)
    assert (await get("https://v6.example/a")).status_code == 200
    assert requests[0].url.host == "2606:4700:4700::1111"
    assert requests[0].extensions["sni_hostname"] == "v6.example"

    hosts["both.example"] = "2606:4700:4700::1111 93.184.216.34"
    pages["both.example/a"] = _html(PAGE)
    assert (await get("https://both.example/a")).status_code == 200
    assert requests[1].url.host == "93.184.216.34"


@pytest.mark.parametrize(
    "address",
    [
        "::ffff:127.0.0.1",
        "::ffff:8.8.8.8",
        "fe80::1",
        "fd00::1",
        "::1",
        "ff02::1",
        "64:ff9b::a00:1",
    ],
)
async def test_refuses_ipv6_that_is_not_a_public_address(web, address):
    get, hosts, _, requests = web
    hosts["inside.example"] = address
    assert (await get("http://inside.example/")).status_code == 404
    assert requests == []


async def test_checks_every_redirect(web):
    get, hosts, pages, requests = web
    hosts["router.lan"] = "192.168.1.1"
    pages["example.com/go"] = httpx.Response(302, headers={"location": "http://router.lan/"})
    assert (await get("https://example.com/go")).status_code == 404
    assert len(requests) == 1

    pages["example.com/moved"] = httpx.Response(301, headers={"location": "/a"})
    pages["example.com/a"] = _html(PAGE)
    assert (await get("https://example.com/moved")).json()["url"] == "https://example.com/a"


@pytest.mark.parametrize(
    "url", ["ftp://example.com/", "https://example.com:8443/", "file:///etc/passwd", "https://"]
)
async def test_refuses_anything_but_ordinary_web_links(web, url):
    get, _, _, requests = web
    assert (await get(url)).status_code == 404
    assert requests == []


async def test_a_page_with_nothing_to_show_is_a_404(web):
    get, _, pages, _ = web
    pages["example.com/empty"] = _html("<html></html>")
    pages["example.com/pdf"] = httpx.Response(200, headers={"content-type": "application/pdf"})
    assert (await get("https://example.com/empty")).status_code == 404
    assert (await get("https://example.com/pdf")).status_code == 404


async def _settle():
    while link_preview._running:
        await asyncio.gather(*link_preview._running.values())


async def test_a_restart_does_not_fetch_again(web):
    get, _, pages, requests = web
    pages["example.com/a"] = _html(PAGE)
    first = await get("https://example.com/a")

    link_preview._cache.clear()
    assert (await get("https://example.com/a")).json() == first.json()
    assert len(requests) == 1


async def test_an_old_preview_is_given_at_once_and_renewed(web, test_db):
    get, _, pages, requests = web
    pages["example.com/a"] = _html("<title>Old</title>")
    await get("https://example.com/a")
    link_preview._cache.clear()
    async with test_db.tx() as conn:
        await conn.execute("UPDATE link_previews SET fetched_at = fetched_at - 90000")

    pages["example.com/a"] = _html("<title>New</title>")
    assert (await get("https://example.com/a")).json()["title"] == "Old"
    await _settle()
    assert (await get("https://example.com/a")).json()["title"] == "New"
    assert len(requests) == 2


async def test_a_page_that_goes_down_keeps_its_preview(web):
    get, _, pages, _ = web
    pages["example.com/a"] = _html("<title>Known</title>")
    await get("https://example.com/a")
    link_preview._cache["https://example.com/a"] = (
        0.0,
        link_preview._cache["https://example.com/a"][1],
    )

    pages["example.com/a"] = httpx.Response(503)
    assert (await get("https://example.com/a")).json()["title"] == "Known"
    await _settle()
    assert (await get("https://example.com/a")).json()["title"] == "Known"


async def test_a_new_message_has_its_preview_ready(web):
    get, _, pages, requests = web
    pages["example.com/a"] = _html(PAGE)
    message = {"type": "CHAN", "sender_name": "Al", "text": "Al: see (https://example.com/a)."}

    await link_preview.prepare_link_preview(message)
    assert requests == []  # Link previews are off.

    await UiPreferenceRepository.set_many({"meshshack-link-previews": "true"})
    await AppSettingsRepository.toggle_blocked_name("Al")
    await link_preview.prepare_link_preview(message)
    assert requests == []  # Nobody will see it.

    await AppSettingsRepository.toggle_blocked_name("Al")
    await link_preview.prepare_link_preview(message)
    assert len(requests) == 1
    assert (await get("https://example.com/a")).status_code == 200
    assert len(requests) == 1


async def test_reads_no_further_than_the_head(web):
    get, _, pages, _ = web
    sent = []

    async def body():
        for part in (b"<html><head><title>Long</title></he", b"ad><body>", b"never read"):
            sent.append(part)
            yield part

    pages["example.com/a"] = httpx.Response(
        200, content=body(), headers={"content-type": "text/html"}
    )
    assert (await get("https://example.com/a")).json()["title"] == "Long"
    assert len(sent) == 2
