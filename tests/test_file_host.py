"""Attachments on a file host of the operator's own."""

import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import httpx
import pytest

from app.public_address import UnknownHost
from app.repository import AppSettingsRepository
from app.routers import attachments

PNG = b"\x89PNG picture"


@pytest.fixture
def host():
    """A small real file host: keeps the last upload, answers with `reply`."""
    state: dict = {"reply": None, "gets": []}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def _answer(self, body: bytes, content_type: str, code: int = 200):
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            state["body"] = self.rfile.read(int(self.headers["Content-Length"]))
            state["authorization"] = self.headers["Authorization"]
            self._answer(state["reply"].encode(), "text/plain", state.get("code", 200))

        def do_GET(self):
            state["gets"].append((self.path, self.headers["Authorization"]))
            picture = self.path.endswith(".png")
            self._answer(PNG, "image/png" if picture else "text/html")

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    state["url"] = f"http://127.0.0.1:{server.server_port}"
    attachments._pictures.clear()
    yield state
    server.shutdown()
    server.server_close()
    attachments._pictures.clear()


async def _use(client, host, **extra):
    body = {"upload_url": f"{host['url']}/up", "field": "f", "authorization": "tok", **extra}
    response = await client.patch("/api/settings", json={"file_host": body})
    assert response.status_code == 200
    return response.json()["file_host"]


@pytest.mark.parametrize(
    "reply",
    ["{}\n", '{{"url": "{}"}}', '{{"files": [{{"url": "{}"}}]}}', '{{"data": {{"link": "{}"}}}}'],
)
async def test_uploads_there_and_shows_its_pictures(test_db, client, host, reply):
    link = f"{host['url']}/a1.png"
    host["reply"] = reply.format(link)
    await _use(client, host)

    sent = await client.post("/api/attachments?filename=a.png", content=PNG)
    assert sent.json() == {"url": link, "size": len(PNG)}
    assert host["authorization"] == "tok"
    assert b'name="f"; filename="a.png"' in host["body"] and PNG in host["body"]

    shown = await client.get("/api/attachments/hosted", params={"url": link})
    assert (shown.content, shown.headers["content-type"]) == (PNG, "image/png")
    # The token stays with uploads: a link in a message never carries it.
    assert host["gets"] == [("/a1.png", None)]
    page = await client.get("/api/attachments/hosted", params={"url": f"{host['url']}/page"})
    assert page.status_code == 404


async def test_a_private_link_from_the_host_is_refused(test_db, client, host):
    host["reply"] = "http://127.0.0.1:1/a.png"
    await _use(client, host)
    response = await client.post("/api/attachments?filename=a.png", content=PNG)
    assert response.status_code == 422
    assert response.json()["detail"] == "The link from 127.0.0.1 is not on a public address"
    assert (await AppSettingsRepository.get()).file_host.origins == []
    got = await client.get("/api/attachments/hosted", params={"url": "http://127.0.0.1:1/a.png"})
    assert got.status_code == 404
    assert host["gets"] == []


async def test_a_lan_host_is_not_fetched_after_switching_away(test_db, client, host):
    link = f"{host['url']}/a.png"
    host["reply"] = link
    await _use(client, host)
    assert (await client.post("/api/attachments?filename=a.png", content=PNG)).status_code == 200
    await client.patch("/api/settings", json={"file_host": {}})
    shown = await client.get("/api/attachments/hosted", params={"url": link})
    assert shown.status_code == 404
    assert host["gets"] == []


async def test_a_public_link_is_fetched_at_the_address_it_resolved_to(
    test_db, client, host, monkeypatch
):
    seen: dict = {}

    class Stream:
        status_code = 200
        headers = {"content-type": "image/png"}

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        def raise_for_status(self):
            return None

        async def aiter_bytes(self):
            yield PNG

    class Client:
        def __init__(self, **kwargs):
            seen["trust_env"] = kwargs.get("trust_env")
            seen["follow_redirects"] = kwargs.get("follow_redirects")

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        def stream(self, method, url, headers=None, extensions=None):
            seen["url"] = httpx.URL(url)
            seen["headers"] = headers or {}
            seen["extensions"] = extensions
            return Stream()

    async def resolve(name, port):
        seen["resolved"] = (name, port)
        return "93.184.216.34"

    monkeypatch.setattr(attachments, "resolve_public_address", resolve)
    monkeypatch.setattr(attachments.httpx, "AsyncClient", Client)
    host["reply"] = "https://cdn.example:8443/a.png"
    await _use(client, host)
    uploaded = await client.post("/api/attachments?filename=a.png", content=PNG)
    assert uploaded.status_code == 200
    assert seen["resolved"] == ("cdn.example", 8443)
    assert (await AppSettingsRepository.get()).file_host.origins == ["https://cdn.example:8443"]

    await client.patch("/api/settings", json={"file_host": {}})
    shown = await client.get(
        "/api/attachments/hosted", params={"url": "https://cdn.example:8443/a.png"}
    )
    assert shown.status_code == 200
    assert shown.content == PNG
    assert seen["url"].host == "93.184.216.34"
    assert seen["headers"]["Host"] == "cdn.example:8443"
    assert seen["extensions"]["sni_hostname"] == "cdn.example"
    assert seen["trust_env"] is False
    assert seen["follow_redirects"] is False

    # A DNS failure is worth another try; it does not mean the link is not ours.
    async def lost(name, port):
        raise UnknownHost()

    monkeypatch.setattr(attachments, "resolve_public_address", lost)
    link = "https://cdn.example:8443/b.png"
    assert (await client.get("/api/attachments/hosted", params={"url": link})).status_code == 422


async def test_other_places_are_never_fetched(test_db, client, host):
    for url in (f"{host['url']}/a.png", "http://127.0.0.1:1/a.png", "file:///etc/passwd", "x"):
        got = await client.get("/api/attachments/hosted", params={"url": url})
        assert got.status_code == 404
    assert host["gets"] == []

    await AppSettingsRepository.update(file_host={"origins": [host["url"]]})
    trick = host["url"].replace("http://", "http://user@")
    got = await client.get("/api/attachments/hosted", params={"url": f"{trick}/a.png"})
    assert got.status_code == 404


async def test_origins_belong_to_the_server_and_outlive_a_change(test_db, client, host):
    host["reply"] = f"{host['url']}/a.png"
    assert (await _use(client, host, origins=["http://evil.example"]))["origins"] == []
    await client.post("/api/attachments?filename=a.png", content=PNG)
    back = await client.patch("/api/settings", json={"file_host": {}})
    assert back.json()["file_host"]["origins"] == [host["url"]]


@pytest.mark.parametrize(
    ("reply", "code", "detail"),
    [
        ("no", 403, "HTTP 403"),
        ("saved!", 200, "refused"),
        ("http://a.example/" + "x" * 120, 200, "too long"),
    ],
)
async def test_a_useless_answer_is_an_error(test_db, client, host, reply, code, detail):
    host.update(reply=reply, code=code)
    await _use(client, host)
    response = await client.post("/api/attachments?filename=a.png", content=PNG)
    assert response.status_code == 422
    assert detail in response.json()["detail"]


async def test_a_bad_upload_address_is_refused(test_db, client):
    for url in ("ftp://a.example", "javascript:1", "https://user:pw@a.example/", "http://a:b/"):
        response = await client.patch("/api/settings", json={"file_host": {"upload_url": url}})
        assert response.status_code == 422, url


async def test_the_token_never_leaves_the_server(test_db, client, host):
    host["reply"] = f"{host['url']}/a.png"
    assert (await _use(client, host))["authorization"] == "********"
    assert "tok" not in (await client.get("/api/settings")).text

    # Saving the form with the hidden value keeps the real one.
    await _use(client, host, field="g", authorization="********")
    await client.post("/api/attachments?filename=a.png", content=PNG)
    assert host["authorization"] == "tok"

    # It is not handed to another address, not even by way of qu.ax.
    moved = {"upload_url": "https://other.example/", "authorization": "********"}
    assert (await client.patch("/api/settings", json={"file_host": moved})).status_code == 400
    await client.patch("/api/settings", json={"file_host": {"authorization": "********"}})
    assert (await AppSettingsRepository.get()).file_host.authorization == ""
