"""Attachment uploads to qu.ax, and qu.ax pictures fetched for the chat."""

import asyncio

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.models import FileHost
from app.routers import attachments


class _FakeUpload:
    """Stands in for httpx.Client and records what was sent."""

    def __init__(self, response: httpx.Response | Exception, sent: list):
        self._response = response
        self._sent = sent

    def __call__(self, *args, **kwargs):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def post(self, url, data=None, files=None):
        name, fileobj, content_type = files["files[]"]
        self._sent.append(
            {"url": url, "data": data, "name": name, "body": fileobj.read(), "type": content_type}
        )
        if isinstance(self._response, Exception):
            raise self._response
        return self._response


def _uploaded(url: str = "https://qu.ax/UjhuW") -> httpx.Response:
    return httpx.Response(
        200, json={"success": True, "files": [{"url": url, "size": 9, "expires": None}]}
    )


@pytest.fixture(autouse=True)
def _default_host(monkeypatch):
    async def host():
        return FileHost()

    monkeypatch.setattr(attachments, "_file_host", host)


@pytest.fixture
def upload(monkeypatch):
    def make(response: httpx.Response | Exception):
        sent: list = []
        monkeypatch.setattr(attachments.httpx, "Client", _FakeUpload(response, sent))
        app = FastAPI()
        app.include_router(attachments.router, prefix="/api")
        return TestClient(app), sent

    return make


def test_uploads_the_file_to_keep_and_returns_the_link(upload):
    client, sent = upload(_uploaded())

    response = client.post(
        "/api/attachments",
        params={"filename": "../My Photo (1).png"},
        content=b"\x89PNG data",
        headers={"content-type": "image/png"},
    )

    assert response.status_code == 200
    assert response.json() == {"url": "https://qu.ax/UjhuW", "size": 9}
    assert sent == [
        {
            "url": attachments.QUAX_UPLOAD,
            "data": {"expiry": "-1"},
            "name": "My_Photo_1_.png",
            "body": b"\x89PNG data",
            "type": "image/png",
        }
    ]


def test_rejects_an_empty_file(upload):
    client, sent = upload(_uploaded())

    response = client.post("/api/attachments", params={"filename": "a.png"}, content=b"")

    assert response.status_code == 400
    assert sent == []


def test_rejects_a_file_over_the_limit(upload, monkeypatch):
    monkeypatch.setattr(attachments, "MAX_ATTACHMENT_BYTES", 4)
    client, sent = upload(_uploaded())

    response = client.post("/api/attachments", params={"filename": "a.bin"}, content=b"12345")

    assert response.status_code == 413
    assert sent == []


@pytest.mark.parametrize(
    "reply",
    [
        httpx.Response(200, text="Internal error"),
        httpx.Response(200, json={"success": False, "errorcode": 400}),
        httpx.Response(200, json={"success": True, "files": []}),
        _uploaded("https://evil.example/UjhuW"),
        _uploaded("https://qu.ax/../x"),
        httpx.Response(500, json={"success": True, "files": [{"url": "https://qu.ax/a"}]}),
    ],
)
def test_reports_a_refused_upload(upload, reply):
    client, _ = upload(reply)

    response = client.post("/api/attachments", params={"filename": "a.png"}, content=b"x")

    assert response.status_code == 422
    assert response.json()["detail"] == "qu.ax refused the upload"


def test_reports_quax_unreachable(upload):
    client, _ = upload(httpx.ConnectError("down"))

    response = client.post("/api/attachments", params={"filename": "a.png"}, content=b"x")

    assert response.status_code == 422
    assert response.json()["detail"] == "Could not reach qu.ax"


def test_requires_a_filename(upload):
    client, _ = upload(_uploaded())

    assert client.post("/api/attachments", content=b"x").status_code == 422


# --- pictures for the chat ---------------------------------------------------

_PNG = b"\x89PNG\r\n\x1a\npicture"


def _share_page(file_id: str, ext: str | None) -> str:
    image = f'<meta property="og:image" content="https://qu.ax/x/{file_id}.{ext}">' if ext else ""
    return f'<html><head><meta property="og:type" content="website">{image}</head></html>'


@pytest.fixture
def quax(monkeypatch):
    """A fake qu.ax: share pages and raw files, recording each request path."""
    attachments._pictures.clear()
    files: dict[str, tuple[str | None, bytes, str]] = {}
    requests: list[str] = []
    state = {"down": False}

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request.url.path)
        if state["down"]:
            raise httpx.ConnectError("down")
        path = request.url.path.strip("/")
        if path.startswith("x/"):
            file_id, _, ext = path[2:].partition(".")
            entry = files.get(file_id)
            if state.get("raw_status"):
                return httpx.Response(state["raw_status"])
            if entry is None or entry[0] != ext:
                return httpx.Response(404)
            if request.headers.get("referer") != "https://qu.ax/":
                # qu.ax sends anyone else back to the share page.
                return httpx.Response(302, headers={"location": f"https://qu.ax/{path}/"})
            return httpx.Response(200, content=entry[1], headers={"content-type": entry[2]})
        entry = files.get(path)
        if entry is None:
            return httpx.Response(404, text="not found")
        return httpx.Response(200, text=_share_page(path, entry[0]))

    real = httpx.AsyncClient

    def fake_client(*args, **kwargs):
        return real(*args, transport=httpx.MockTransport(handler), **kwargs)

    monkeypatch.setattr(attachments.httpx, "AsyncClient", fake_client)
    app = FastAPI()
    app.include_router(attachments.router, prefix="/api")
    yield TestClient(app), files, requests, state
    attachments._pictures.clear()


def test_fetches_a_picture_once_and_serves_it_safely(quax):
    client, files, requests, _ = quax
    files["UjhuW"] = ("png", _PNG, "image/png")

    first = client.get("/api/attachments/qu.ax/UjhuW")
    second = client.get("/api/attachments/qu.ax/UjhuW")

    assert first.status_code == 200
    assert first.content == _PNG
    assert first.headers["content-type"] == "image/png"
    assert first.headers["x-content-type-options"] == "nosniff"
    assert "sandbox" in first.headers["content-security-policy"]
    assert "max-age" in first.headers["cache-control"]
    assert second.content == _PNG
    assert requests == ["/UjhuW", "/x/UjhuW.png"]


def test_a_file_that_is_not_a_picture_is_a_404_and_remembered(quax):
    client, files, requests, _ = quax
    files["DocAb"] = (None, b"%PDF", "application/pdf")

    assert client.get("/api/attachments/qu.ax/DocAb").status_code == 404
    assert client.get("/api/attachments/qu.ax/DocAb").status_code == 404
    assert requests == ["/DocAb"]


def test_file_details_come_from_the_share_page(quax, monkeypatch):
    client, files, _, _ = quax
    attachments._files.clear()
    attachments._remember_file(
        "DocAb",
        '<meta property="og:description" content="Net &amp; Notes - v2.pdf - 217.26 KB">',
    )
    assert client.get("/api/attachments/qu.ax/DocAb/info").json() == {
        "name": "Net & Notes - v2.pdf",
        "size": "217.26 KB",
    }
    files["NoInf"] = (None, b"x", "application/zip")
    assert client.get("/api/attachments/qu.ax/NoInf/info").status_code == 404
    assert client.get("/api/attachments/qu.ax/a.b/info").status_code == 404
    attachments._files.clear()


def test_a_missing_file_is_a_404(quax):
    client, _, _, _ = quax

    assert client.get("/api/attachments/qu.ax/Gone1").status_code == 404


def test_only_listed_picture_types_are_served(quax):
    client, files, requests, _ = quax
    files["Svg01"] = ("svg", b"<svg onload=alert(1)>", "image/svg+xml")

    assert client.get("/api/attachments/qu.ax/Svg01").status_code == 404
    assert requests == ["/Svg01"]


def test_a_raw_file_that_is_not_an_image_is_refused(quax):
    client, files, _, _ = quax
    files["Fake1"] = ("png", b"<html>", "text/html")

    assert client.get("/api/attachments/qu.ax/Fake1").status_code == 404


def test_a_picture_over_the_limit_is_refused(quax, monkeypatch):
    client, files, _, _ = quax
    monkeypatch.setattr(attachments, "MAX_PICTURE_BYTES", 4)
    files["Big01"] = ("jpg", b"123456", "image/jpeg")

    assert client.get("/api/attachments/qu.ax/Big01").status_code == 404


@pytest.mark.parametrize("bad", ["a.b", "a" * 33, "a-b", "a_b"])
def test_only_plain_file_ids_are_fetched(quax, bad):
    client, _, requests, _ = quax

    assert client.get(f"/api/attachments/qu.ax/{bad}").status_code == 404
    assert requests == []


def test_quax_unreachable_is_an_error_and_not_remembered(quax):
    client, files, _, state = quax
    files["UjhuW"] = ("png", _PNG, "image/png")
    state["down"] = True

    response = client.get("/api/attachments/qu.ax/UjhuW")
    assert response.status_code == 422
    assert response.json()["detail"] == "Could not reach qu.ax"

    state["down"] = False
    assert client.get("/api/attachments/qu.ax/UjhuW").content == _PNG


@pytest.mark.parametrize("status", [429, 503])
def test_a_passing_error_for_the_file_itself_is_not_remembered(quax, status):
    client, files, _, state = quax
    files["UjhuW"] = ("png", _PNG, "image/png")
    state["raw_status"] = status
    assert client.get("/api/attachments/qu.ax/UjhuW").status_code == 422

    state["raw_status"] = None
    assert client.get("/api/attachments/qu.ax/UjhuW").content == _PNG


async def test_concurrent_requests_share_one_fetch(monkeypatch):
    attachments._pictures.clear()
    calls = 0
    release = asyncio.Event()

    async def slow_fetch(file_id):
        nonlocal calls
        calls += 1
        await release.wait()
        return (_PNG, "image/png")

    monkeypatch.setattr(attachments, "_fetch_picture", slow_fetch)
    waiting = [asyncio.create_task(attachments.get_picture("Share1")) for _ in range(3)]
    await asyncio.sleep(0)
    release.set()
    responses = await asyncio.gather(*waiting)

    assert calls == 1
    assert [r.body for r in responses] == [_PNG] * 3
    attachments._pictures.clear()


async def test_the_first_reader_leaving_does_not_strand_the_others(monkeypatch):
    attachments._pictures.clear()
    release = asyncio.Event()

    async def slow_fetch(file_id):
        await release.wait()
        return (_PNG, "image/png")

    monkeypatch.setattr(attachments, "_fetch_picture", slow_fetch)
    first = asyncio.create_task(attachments.get_picture("Leave1"))
    await asyncio.sleep(0)
    second = asyncio.create_task(attachments.get_picture("Leave1"))
    await asyncio.sleep(0)
    first.cancel()
    await asyncio.sleep(0)
    release.set()

    assert (await asyncio.wait_for(second, 1)).body == _PNG
    assert first.cancelled()
    assert attachments._fetching == {}
    attachments._pictures.clear()


def test_the_cache_drops_the_oldest_past_its_size():
    cache = attachments._PictureCache(max_bytes=10)
    cache.put("a", (b"12345", "image/png"))
    cache.put("b", (b"12345", "image/png"))
    cache.put("none", None)
    assert cache.get("a") == (True, (b"12345", "image/png"))  # now newer than b

    cache.put("c", (b"123", "image/png"))

    assert cache.get("b") == (False, None)
    assert cache.get("a") == (True, (b"12345", "image/png"))
    assert cache.get("c") == (True, (b"123", "image/png"))
    assert cache.get("none") == (True, None)
