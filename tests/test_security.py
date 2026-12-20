"""Tests for optional app-wide HTTP Basic authentication."""

from __future__ import annotations

import base64

import pytest
from fastapi import FastAPI, WebSocket
from fastapi.testclient import TestClient
from starlette.testclient import WebSocketDenialResponse

from app.config import Settings
from app.security import add_optional_basic_auth_middleware


def _auth_header(username: str, password: str) -> dict[str, str]:
    token = base64.b64encode(f"{username}:{password}".encode()).decode("ascii")
    return {"Authorization": f"Basic {token}"}


def _build_app(*, username: str = "", password: str = "") -> FastAPI:
    settings = Settings(
        serial_port="",
        tcp_host="",
        ble_address="",
        basic_auth_username=username,
        basic_auth_password=password,
    )
    app = FastAPI()
    add_optional_basic_auth_middleware(app, settings)

    @app.get("/protected")
    async def protected():
        return {"ok": True}

    @app.websocket("/ws")
    async def websocket_endpoint(websocket: WebSocket) -> None:
        await websocket.accept()
        await websocket.send_json({"ok": True})
        await websocket.close()

    return app


def test_http_request_is_denied_without_basic_auth_credentials():
    app = _build_app(username="mesh", password="secret")

    with TestClient(app) as client:
        response = client.get("/protected")

    assert response.status_code == 401
    assert response.json() == {"detail": "Unauthorized"}
    assert response.headers["www-authenticate"] == 'Basic realm="RemoteTerm", charset="UTF-8"'
    assert response.headers["cache-control"] == "no-store"


def test_http_request_is_allowed_with_valid_basic_auth_credentials():
    app = _build_app(username="mesh", password="secret")

    with TestClient(app) as client:
        response = client.get("/protected", headers=_auth_header("mesh", "secret"))

    assert response.status_code == 200
    assert response.json() == {"ok": True}


def test_non_ascii_wrong_password_is_denied_not_an_error():
    app = _build_app(username="mesh", password="secret")

    with TestClient(app) as client:
        response = client.get("/protected", headers=_auth_header("mesh", "sécret"))

    assert response.status_code == 401


def test_non_ascii_configured_credentials_are_accepted():
    app = _build_app(username="mésh", password="sécret")

    with TestClient(app) as client:
        response = client.get("/protected", headers=_auth_header("mésh", "sécret"))

    assert response.status_code == 200


def test_http_request_accepts_case_insensitive_basic_auth_scheme():
    app = _build_app(username="mesh", password="secret")
    header = _auth_header("mesh", "secret")
    header["Authorization"] = header["Authorization"].replace("Basic", "basic")

    with TestClient(app) as client:
        response = client.get("/protected", headers=header)

    assert response.status_code == 200
    assert response.json() == {"ok": True}


def test_websocket_handshake_is_denied_without_basic_auth_credentials():
    app = _build_app(username="mesh", password="secret")

    with TestClient(app) as client:
        with pytest.raises(WebSocketDenialResponse) as exc_info:
            with client.websocket_connect("/ws"):
                pass

    response = exc_info.value
    assert response.status_code == 401
    assert response.json() == {"detail": "Unauthorized"}
    assert response.headers["www-authenticate"] == 'Basic realm="RemoteTerm", charset="UTF-8"'


def test_websocket_handshake_is_allowed_with_valid_basic_auth_credentials():
    app = _build_app(username="mesh", password="secret")

    with TestClient(app) as client:
        with client.websocket_connect("/ws", headers=_auth_header("mesh", "secret")) as websocket:
            assert websocket.receive_json() == {"ok": True}


def test_non_ascii_credentials_get_401_not_500():
    app = _build_app(username="mesh", password="secret")

    with TestClient(app) as client:
        response = client.get("/protected", headers=_auth_header("mesh", "sécret"))

    assert response.status_code == 401


def test_non_ascii_configured_password_is_accepted():
    app = _build_app(username="mesh", password="sécret")

    with TestClient(app) as client:
        response = client.get("/protected", headers=_auth_header("mesh", "sécret"))

    assert response.status_code == 200


class TestLoginLockout:
    def test_wrong_passwords_lock_the_client_out(self):
        from app.security import LOGIN_MAX_FAILURES

        app = _build_app(username="mesh", password="secret")
        with TestClient(app) as client:
            for _ in range(LOGIN_MAX_FAILURES - 1):
                assert (
                    client.get("/protected", headers=_auth_header("mesh", "x")).status_code == 401
                )
            assert client.get("/protected", headers=_auth_header("mesh", "x")).status_code == 401

            locked = client.get("/protected", headers=_auth_header("mesh", "secret"))
            assert locked.status_code == 429
            assert int(locked.headers["retry-after"]) > 0

    def test_requests_without_credentials_do_not_count(self):
        from app.security import LOGIN_MAX_FAILURES

        app = _build_app(username="mesh", password="secret")
        with TestClient(app) as client:
            for _ in range(LOGIN_MAX_FAILURES * 2):
                assert client.get("/protected").status_code == 401
            ok = client.get("/protected", headers=_auth_header("mesh", "secret"))
            assert ok.status_code == 200

    def test_a_good_login_clears_earlier_failures(self):
        from app.security import LOGIN_MAX_FAILURES

        app = _build_app(username="mesh", password="secret")
        with TestClient(app) as client:
            for _ in range(LOGIN_MAX_FAILURES - 1):
                client.get("/protected", headers=_auth_header("mesh", "x"))
            assert (
                client.get("/protected", headers=_auth_header("mesh", "secret")).status_code == 200
            )
            assert client.get("/protected", headers=_auth_header("mesh", "x")).status_code == 401
            assert (
                client.get("/protected", headers=_auth_header("mesh", "secret")).status_code == 200
            )

    def test_lockout_expires(self):
        from app.security import LOGIN_LOCKOUT_SECONDS, LOGIN_MAX_FAILURES, _LoginLimiter

        limiter = _LoginLimiter()
        for i in range(LOGIN_MAX_FAILURES):
            locked = limiter.record_failure("1.2.3.4", 100.0 + i)
        assert locked
        assert limiter.retry_after("1.2.3.4", 120.0) > 0
        assert limiter.retry_after("5.6.7.8", 120.0) == 0
        assert limiter.retry_after("1.2.3.4", 110.0 + LOGIN_LOCKOUT_SECONDS) == 0


class TestClientAddress:
    @pytest.mark.parametrize(
        ("peer", "headers", "expected"),
        [
            ("8.8.8.8", [(b"cf-connecting-ip", b"198.51.100.1")], "8.8.8.8"),
            ("172.25.0.3", [(b"cf-connecting-ip", b"198.51.100.1")], "198.51.100.1"),
            ("127.0.0.1", [(b"x-forwarded-for", b"1.1.1.1, 198.51.100.2")], "198.51.100.2"),
            ("192.168.1.5", [], "192.168.1.5"),
        ],
    )
    def test_trusts_forwarded_headers_only_from_a_local_proxy(self, peer, headers, expected):
        from app.security import client_address

        scope = {"type": "http", "client": (peer, 1234), "headers": headers}
        assert client_address(scope) == expected
