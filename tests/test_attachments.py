"""Attachment uploads to catbox.moe."""

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import attachments


class _FakeCatbox:
    """Stands in for httpx.AsyncClient and records what was sent."""

    def __init__(self, response: httpx.Response | Exception, sent: list):
        self._response = response
        self._sent = sent

    def __call__(self, *args, **kwargs):
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def post(self, url, data=None, files=None):
        name, fileobj, content_type = files["fileToUpload"]
        self._sent.append(
            {"url": url, "data": data, "name": name, "body": fileobj.read(), "type": content_type}
        )
        if isinstance(self._response, Exception):
            raise self._response
        return self._response


@pytest.fixture
def upload(monkeypatch):
    def make(response: httpx.Response | Exception):
        sent: list = []
        monkeypatch.setattr(attachments.httpx, "AsyncClient", _FakeCatbox(response, sent))
        app = FastAPI()
        app.include_router(attachments.router, prefix="/api")
        return TestClient(app), sent

    return make


def test_uploads_the_file_and_returns_the_link(upload):
    client, sent = upload(httpx.Response(200, text="https://files.catbox.moe/ab12cd.png\n"))

    response = client.post(
        "/api/attachments",
        params={"filename": "../My Photo (1).png"},
        content=b"\x89PNG data",
        headers={"content-type": "image/png"},
    )

    assert response.status_code == 200
    assert response.json() == {"url": "https://files.catbox.moe/ab12cd.png", "size": 9}
    assert sent == [
        {
            "url": attachments.CATBOX_API,
            "data": {"reqtype": "fileupload"},
            "name": "My_Photo_1_.png",
            "body": b"\x89PNG data",
            "type": "image/png",
        }
    ]


def test_rejects_an_empty_file(upload):
    client, sent = upload(httpx.Response(200, text="https://files.catbox.moe/x.png"))

    response = client.post("/api/attachments", params={"filename": "a.png"}, content=b"")

    assert response.status_code == 400
    assert sent == []


def test_rejects_a_file_over_the_limit(upload, monkeypatch):
    monkeypatch.setattr(attachments, "MAX_ATTACHMENT_BYTES", 4)
    client, sent = upload(httpx.Response(200, text="https://files.catbox.moe/x.png"))

    response = client.post("/api/attachments", params={"filename": "a.bin"}, content=b"12345")

    assert response.status_code == 413
    assert sent == []


@pytest.mark.parametrize(
    "reply",
    [
        httpx.Response(200, text="Internal error"),
        httpx.Response(200, text="https://evil.example/x.png"),
        httpx.Response(500, text="https://files.catbox.moe/x.png"),
    ],
)
def test_reports_a_refused_upload(upload, reply):
    client, _ = upload(reply)

    response = client.post("/api/attachments", params={"filename": "a.png"}, content=b"x")

    assert response.status_code == 502
    assert response.json()["detail"] == "catbox.moe refused the upload"


def test_reports_catbox_unreachable(upload):
    client, _ = upload(httpx.ConnectError("down"))

    response = client.post("/api/attachments", params={"filename": "a.png"}, content=b"x")

    assert response.status_code == 502
    assert response.json()["detail"] == "Could not reach catbox.moe"


def test_requires_a_filename(upload):
    client, _ = upload(httpx.Response(200, text="https://files.catbox.moe/x.png"))

    assert client.post("/api/attachments", content=b"x").status_code == 422
