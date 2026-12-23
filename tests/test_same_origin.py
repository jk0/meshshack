"""Same-origin checks for browser writes and WebSocket handshakes."""

from __future__ import annotations

import logging

import pytest
from fastapi import FastAPI, WebSocket
from fastapi.testclient import TestClient
from pydantic import ValidationError
from starlette.testclient import WebSocketDenialResponse

from app.config import Settings
from app.security import (
    add_optional_basic_auth_middleware,
    add_same_origin_middleware,
    parse_allowed_origins,
)


def _settings(**overrides) -> Settings:
    values = {"serial_port": "", "tcp_host": "", "ble_address": ""}
    values.update(overrides)
    return Settings(**values)


def _build_app(**setting_overrides) -> FastAPI:
    app = FastAPI()
    settings = _settings(**setting_overrides)
    add_optional_basic_auth_middleware(app, settings)
    add_same_origin_middleware(app, settings)

    @app.api_route(
        "/action",
        methods=["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"],
    )
    async def action():
        return {"ok": True}

    @app.websocket("/ws")
    async def websocket_endpoint(websocket: WebSocket) -> None:
        await websocket.accept()
        await websocket.send_json({"ok": True})
        await websocket.close()

    return app


def _post(app: FastAPI, *, base_url: str = "http://mesh.example", **headers: str):
    with TestClient(app, base_url=base_url) as client:
        return client.post("/action", headers=headers)


def test_same_origin_post_is_allowed():
    response = _post(_build_app(), Origin="https://mesh.example")

    assert response.status_code == 200
    assert response.json() == {"ok": True}
    assert "access-control-allow-origin" not in response.headers


def test_cross_origin_post_is_rejected():
    response = _post(_build_app(), Origin="https://attacker.example")

    assert response.status_code == 403
    assert response.json() == {"detail": "Cross-origin request blocked"}
    assert response.headers["cache-control"] == "no-store"
    assert "access-control-allow-origin" not in response.headers
    assert "access-control-allow-credentials" not in response.headers


@pytest.mark.parametrize("method", ["PUT", "PATCH", "DELETE"])
def test_other_unsafe_methods_are_rejected_cross_origin(method: str):
    app = _build_app()
    with TestClient(app, base_url="http://mesh.example") as client:
        response = client.request(method, "/action", headers={"Origin": "https://attacker.example"})

    assert response.status_code == 403


@pytest.mark.parametrize("method", ["GET", "HEAD", "OPTIONS"])
def test_safe_methods_stay_available_cross_origin(method: str):
    app = _build_app()
    with TestClient(app, base_url="http://mesh.example") as client:
        response = client.request(method, "/action", headers={"Origin": "https://attacker.example"})

    assert response.status_code == 200
    assert "access-control-allow-origin" not in response.headers


def test_missing_origin_is_allowed():
    response = _post(_build_app())

    assert response.status_code == 200


def test_null_origin_is_rejected():
    response = _post(_build_app(), Origin="null")

    assert response.status_code == 403


def test_origin_on_a_different_port_is_rejected():
    response = _post(
        _build_app(),
        base_url="http://mesh.example:8443",
        Origin="https://mesh.example",
    )

    assert response.status_code == 403


def test_explicit_matching_port_is_allowed():
    response = _post(
        _build_app(),
        base_url="http://127.0.0.1:8000",
        Origin="http://127.0.0.1:8000",
    )

    assert response.status_code == 200


def test_forwarded_host_is_honored_for_a_loopback_upstream():
    response = _post(
        _build_app(),
        base_url="http://127.0.0.1:8000",
        Origin="https://mesh.example",
        **{"X-Forwarded-Host": "mesh.example"},
    )

    assert response.status_code == 200


def test_forwarded_host_uses_the_last_value_when_a_proxy_appends():
    response = _post(
        _build_app(),
        base_url="http://127.0.0.1:8000",
        Origin="https://attacker.example",
        **{"X-Forwarded-Host": "attacker.example, mesh.example"},
    )

    assert response.status_code == 403


def test_forwarded_host_is_ignored_when_host_is_already_public():
    response = _post(
        _build_app(),
        Origin="https://attacker.example",
        **{"X-Forwarded-Host": "attacker.example"},
    )

    assert response.status_code == 403


def test_trust_forwarded_host_allows_a_rewritten_public_upstream():
    response = _post(
        _build_app(trust_forwarded_host=True),
        base_url="http://10.1.2.3:8000",
        Origin="https://mesh.example",
        **{"X-Forwarded-Host": "mesh.example"},
    )

    assert response.status_code == 200


def test_allowed_origins_setting_permits_a_listed_origin():
    response = _post(
        _build_app(allowed_origins="https://ha.example, http://radio.local:8123"),
        Origin="https://ha.example",
    )

    assert response.status_code == 200


def test_allowed_origins_rejects_a_wildcard():
    with pytest.raises(ValidationError, match="MESHCORE_ALLOWED_ORIGINS"):
        _settings(allowed_origins="*")
    with pytest.raises(ValueError, match="Wildcards are not allowed"):
        parse_allowed_origins("https://*.example")


def test_websocket_same_origin_is_allowed():
    app = _build_app()
    # TestClient's default Host is "testserver", so set the header the browser would send.
    with TestClient(app) as client:
        with client.websocket_connect(
            "/ws",
            headers={"Host": "mesh.example", "Origin": "https://mesh.example"},
        ) as websocket:
            assert websocket.receive_json() == {"ok": True}


def test_websocket_cross_origin_is_rejected():
    app = _build_app()
    with TestClient(app) as client:
        with pytest.raises(WebSocketDenialResponse) as exc_info:
            with client.websocket_connect(
                "/ws",
                headers={"Host": "mesh.example", "Origin": "https://attacker.example"},
            ):
                pass

    assert exc_info.value.status_code == 403
    assert exc_info.value.json() == {"detail": "Cross-origin request blocked"}


def test_websocket_without_origin_is_allowed():
    app = _build_app()
    with TestClient(app) as client:
        with client.websocket_connect("/ws", headers={"Host": "mesh.example"}) as websocket:
            assert websocket.receive_json() == {"ok": True}


def test_websocket_forwarded_host_is_allowed_for_loopback():
    app = _build_app()
    with TestClient(app) as client:
        with client.websocket_connect(
            "/ws",
            headers={
                "Host": "127.0.0.1:8000",
                "Origin": "https://mesh.example",
                "X-Forwarded-Host": "mesh.example",
            },
        ) as websocket:
            assert websocket.receive_json() == {"ok": True}


def test_cross_origin_post_is_blocked_before_basic_auth():
    app = _build_app(basic_auth_username="mesh", basic_auth_password="secret")
    response = _post(app, Origin="https://attacker.example")

    assert response.status_code == 403
    assert "www-authenticate" not in response.headers


def test_same_origin_post_still_requires_basic_auth():
    app = _build_app(basic_auth_username="mesh", basic_auth_password="secret")
    response = _post(app, Origin="https://mesh.example")

    assert response.status_code == 401


class TestAllowedOriginCors:
    """An allowlisted site must be able to send JSON and read the reply."""

    def _preflight(self, app: FastAPI, origin: str):
        with TestClient(app, base_url="http://mesh.example") as client:
            return client.options(
                "/action",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "content-type",
                },
            )

    def test_preflight_from_allowed_origin_succeeds(self):
        app = _build_app(allowed_origins="https://ha.example")

        response = self._preflight(app, "https://ha.example")

        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == "https://ha.example"
        assert response.headers["access-control-allow-credentials"] == "true"

    def test_preflight_succeeds_before_basic_auth(self):
        # Browsers never send credentials on a preflight.
        app = _build_app(
            allowed_origins="https://ha.example",
            basic_auth_username="mesh",
            basic_auth_password="secret",
        )

        response = self._preflight(app, "https://ha.example")

        assert response.status_code == 200

    def test_allowed_origin_post_gets_cors_headers(self):
        app = _build_app(allowed_origins="https://ha.example:8123")

        response = _post(app, Origin="https://ha.example:8123")

        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == "https://ha.example:8123"

    @staticmethod
    def _cors_headers(response) -> list[str]:
        return [name for name in response.headers if name.lower().startswith("access-control-")]

    def test_other_origins_get_no_cors_headers_at_all(self):
        app = _build_app(allowed_origins="https://ha.example")

        with TestClient(app, base_url="http://mesh.example") as client:
            get = client.get("/action", headers={"Origin": "https://evil.example"})
        preflight = self._preflight(app, "https://evil.example")
        post = _post(app, Origin="https://evil.example")

        assert get.status_code == 200
        assert self._cors_headers(get) == []
        assert self._cors_headers(preflight) == []
        assert post.status_code == 403
        assert self._cors_headers(post) == []

    def test_refused_preflight_cannot_unlock_a_forged_forwarded_host(self):
        # A browser may only attach X-Forwarded-Host after a preflight grants it.
        app = _build_app(allowed_origins="https://ha.example")

        with TestClient(app, base_url="http://mesh.example") as client:
            response = client.options(
                "/action",
                headers={
                    "Origin": "https://evil.example",
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "x-forwarded-host",
                },
            )

        assert self._cors_headers(response) == []

    def test_responses_vary_on_origin_when_an_allowlist_is_set(self):
        app = _build_app(allowed_origins="https://ha.example")

        with TestClient(app, base_url="http://mesh.example") as client:
            no_origin = client.get("/action")
            allowed = client.get("/action", headers={"Origin": "https://ha.example"})

        assert "Origin" in no_origin.headers["vary"]
        assert "Origin" in allowed.headers["vary"]

    def test_no_allowlist_means_no_cors_at_all(self):
        app = _build_app()

        response = self._preflight(app, "https://ha.example")

        assert "access-control-allow-origin" not in response.headers


class TestRefusedHandshakeLogNoise:
    """uvicorn logs an error after every refused WebSocket handshake although
    the refusal was sent correctly; only that record, for our refusals, is dropped."""

    @staticmethod
    def _record(message: str) -> logging.LogRecord:
        return logging.LogRecord("uvicorn.error", logging.ERROR, __file__, 1, message, None, None)

    def test_drops_the_record_after_a_refusal_made_here(self):
        import contextvars

        from app.security import _refused_handshake_filter, _ws_refusal_sent

        def after_refusal():
            _ws_refusal_sent.set(True)
            return _refused_handshake_filter.filter(
                self._record("ASGI callable returned without completing handshake.")
            )

        assert contextvars.copy_context().run(after_refusal) is False

    def test_keeps_it_for_real_app_bugs_and_keeps_other_errors(self):
        import contextvars

        from app.security import _refused_handshake_filter, _ws_refusal_sent

        assert (
            _refused_handshake_filter.filter(
                self._record("ASGI callable returned without completing handshake.")
            )
            is True
        )

        def other_error_after_refusal():
            _ws_refusal_sent.set(True)
            return _refused_handshake_filter.filter(self._record("Exception in ASGI application"))

        assert contextvars.copy_context().run(other_error_after_refusal) is True


class TestAllowedHosts:
    """MESHCORE_ALLOWED_HOSTS stops DNS rebinding, where Origin and Host match."""

    def test_rebinding_host_is_refused_even_with_matching_origin(self):
        client = TestClient(_build_app(allowed_hosts="meshshack.lan"))
        response = client.post(
            "/action",
            headers={"host": "evil.example:8000", "origin": "http://evil.example:8000"},
        )
        assert response.status_code == 421

    def test_listed_host_and_loopback_are_served(self):
        client = TestClient(_build_app(allowed_hosts="meshshack.lan, 192.168.1.10:8000"))
        assert client.get("/action", headers={"host": "meshshack.lan:8000"}).status_code == 200
        assert client.get("/action", headers={"host": "192.168.1.10:8000"}).status_code == 200
        assert client.get("/action", headers={"host": "192.168.1.10:9000"}).status_code == 421
        assert client.get("/action", headers={"host": "127.0.0.1:8000"}).status_code == 200
        assert client.get("/action", headers={"host": "localhost"}).status_code == 200

    def test_rebinding_websocket_is_refused(self):
        client = TestClient(_build_app(allowed_hosts="meshshack.lan"))
        with pytest.raises(WebSocketDenialResponse):
            with client.websocket_connect("/ws", headers={"host": "evil.example"}):
                pass

    def test_unset_answers_any_host(self):
        client = TestClient(_build_app())
        assert client.get("/action", headers={"host": "anything.example"}).status_code == 200

    def test_invalid_entry_is_rejected_at_startup(self):
        with pytest.raises(ValidationError):
            _settings(allowed_hosts="bad host name:99999")
