"""ASGI middleware for optional Basic auth and same-origin browser requests."""

from __future__ import annotations

import base64
import binascii
import ipaddress
import json
import logging
import secrets
import time
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

from starlette.datastructures import Headers, MutableHeaders
from starlette.middleware.cors import CORSMiddleware

logger = logging.getLogger(__name__)

_AUTH_REALM = "RemoteTerm"
_UNAUTHORIZED_BODY = json.dumps({"detail": "Unauthorized"}).encode("utf-8")
_FORBIDDEN_BODY = json.dumps({"detail": "Cross-origin request blocked"}).encode("utf-8")
_SAFE_HTTP_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})

# Set when this module refuses a WebSocket handshake with an HTTP response.
# uvicorn then logs "ASGI callable returned without completing handshake."
# at error level although the refusal was sent correctly; the filter below
# drops that one record for refusals made here, and nothing else.
_ws_refusal_sent: ContextVar[bool] = ContextVar("_ws_refusal_sent", default=False)
_UVICORN_HANDSHAKE_MESSAGE = "ASGI callable returned without completing handshake."


class _RefusedHandshakeLogFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        return not (_ws_refusal_sent.get() and record.getMessage() == _UVICORN_HANDSHAKE_MESSAGE)


_refused_handshake_filter = _RefusedHandshakeLogFilter()


def _install_refused_handshake_filter() -> None:
    uvicorn_logger = logging.getLogger("uvicorn.error")
    if _refused_handshake_filter not in uvicorn_logger.filters:
        uvicorn_logger.addFilter(_refused_handshake_filter)


LOGIN_MAX_FAILURES = 10
LOGIN_WINDOW_SECONDS = 10 * 60
LOGIN_LOCKOUT_SECONDS = 15 * 60
_MAX_TRACKED_CLIENTS = 10_000
_TOO_MANY_BODY = b'{"detail":"Too many failed logins. Try again later."}'


def _is_proxy_address(host: str) -> bool:
    """Loopback or private: a reverse proxy or tunnel on this machine or LAN."""
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return False
    return address.is_loopback or address.is_private


def client_address(scope: dict[str, Any]) -> str:
    """The client a login attempt counts against.

    The connecting address, unless that is a proxy on this machine or LAN
    (cloudflared, Nginx, Caddy): then the client the proxy reports, from
    CF-Connecting-IP or the last X-Forwarded-For entry (the one the proxy
    added). A client that reaches the app directly from the internet cannot
    choose its own key this way.
    """
    peer = (scope.get("client") or ("", 0))[0] or ""
    if not _is_proxy_address(peer):
        return peer
    forwarded = _first_header(scope, b"cf-connecting-ip")
    if forwarded and forwarded.strip():
        return forwarded.strip()
    hops: list[str] = []
    for value in _header_values(scope, b"x-forwarded-for"):
        hops.extend(part.strip() for part in value.split(","))
    hops = [hop for hop in hops if hop]
    return hops[-1] if hops else peer


class _LoginLimiter:
    """Locks out a client after too many wrong passwords in a short time."""

    def __init__(self) -> None:
        self._failures: dict[str, list[float]] = {}
        self._locked_until: dict[str, float] = {}

    def retry_after(self, client: str, now: float) -> int:
        """Seconds the client is still locked out for, or 0."""
        until = self._locked_until.get(client)
        if until is None:
            return 0
        if until <= now:
            del self._locked_until[client]
            return 0
        return max(1, int(until - now))

    def record_failure(self, client: str, now: float) -> bool:
        """Count a wrong password; True when this one locks the client out."""
        recent = [t for t in self._failures.get(client, []) if now - t < LOGIN_WINDOW_SECONDS]
        recent.append(now)
        if len(recent) >= LOGIN_MAX_FAILURES:
            self._failures.pop(client, None)
            self._locked_until[client] = now + LOGIN_LOCKOUT_SECONDS
            return True
        self._failures[client] = recent
        if len(self._failures) > _MAX_TRACKED_CLIENTS:
            self._prune(now)
        return False

    def record_success(self, client: str) -> None:
        self._failures.pop(client, None)

    def _prune(self, now: float) -> None:
        self._failures = {
            client: times
            for client, times in self._failures.items()
            if times and now - times[-1] < LOGIN_WINDOW_SECONDS
        }
        self._locked_until = {c: u for c, u in self._locked_until.items() if u > now}


class BasicAuthMiddleware:
    """Protect all HTTP and WebSocket entrypoints with HTTP Basic auth.

    A client that sends a wrong username or password LOGIN_MAX_FAILURES times
    within LOGIN_WINDOW_SECONDS gets 429 for LOGIN_LOCKOUT_SECONDS. A request
    with no credentials at all (a browser's first try, before its login
    prompt) does not count.
    """

    def __init__(self, app, *, username: str, password: str, realm: str = _AUTH_REALM) -> None:
        self.app = app
        self.limiter = _LoginLimiter()
        # compare_digest raises TypeError on non-ASCII str, so compare UTF-8 bytes.
        self.username = username.encode("utf-8")
        self.password = password.encode("utf-8")
        self.realm = realm
        self._challenge_value = f'Basic realm="{realm}", charset="UTF-8"'.encode("latin-1")

    @staticmethod
    def _has_credentials(scope: dict[str, Any]) -> bool:
        return bool(Headers(scope=scope).get("authorization"))

    def _is_authorized(self, scope: dict[str, Any]) -> bool:
        headers = Headers(scope=scope)
        authorization = headers.get("authorization")
        if not authorization:
            return False

        scheme, _, token = authorization.partition(" ")
        if not token or scheme.lower() != "basic":
            return False

        token = token.strip()
        try:
            decoded = base64.b64decode(token, validate=True).decode("utf-8")
        except (binascii.Error, UnicodeDecodeError):
            logger.debug("Rejecting malformed basic auth header")
            return False

        username, sep, password = decoded.partition(":")
        if not sep:
            return False

        # Evaluate both so timing doesn't reveal whether the username matched.
        username_ok = secrets.compare_digest(username.encode("utf-8"), self.username)
        password_ok = secrets.compare_digest(password.encode("utf-8"), self.password)
        return username_ok and password_ok

    async def _send_unauthorized(self, send, event_prefix: str) -> None:
        """Send a 401; event_prefix is "http" or "websocket.http" (WS denial response)."""
        await send(
            {
                "type": f"{event_prefix}.response.start",
                "status": 401,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"cache-control", b"no-store"),
                    (b"content-length", str(len(_UNAUTHORIZED_BODY)).encode("ascii")),
                    (b"www-authenticate", self._challenge_value),
                ],
            }
        )
        await send({"type": f"{event_prefix}.response.body", "body": _UNAUTHORIZED_BODY})

    async def _send_too_many(self, send, event_prefix: str, retry_after: int) -> None:
        await send(
            {
                "type": f"{event_prefix}.response.start",
                "status": 429,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"cache-control", b"no-store"),
                    (b"content-length", str(len(_TOO_MANY_BODY)).encode("ascii")),
                    (b"retry-after", str(retry_after).encode("ascii")),
                ],
            }
        )
        await send({"type": f"{event_prefix}.response.body", "body": _TOO_MANY_BODY})

    async def __call__(self, scope, receive, send) -> None:
        scope_type = scope["type"]
        if scope_type not in {"http", "websocket"}:
            await self.app(scope, receive, send)
            return

        event_prefix = "http" if scope_type == "http" else "websocket.http"
        client = client_address(scope)
        now = time.monotonic()
        retry_after = self.limiter.retry_after(client, now)
        if retry_after:
            if scope_type == "websocket":
                _ws_refusal_sent.set(True)
            await self._send_too_many(send, event_prefix, retry_after)
            return

        if self._is_authorized(scope):
            self.limiter.record_success(client)
            await self.app(scope, receive, send)
            return

        if self._has_credentials(scope) and self.limiter.record_failure(client, now):
            logger.warning(
                "Locked out %s for %d minutes after %d failed logins",
                client or "unknown client",
                LOGIN_LOCKOUT_SECONDS // 60,
                LOGIN_MAX_FAILURES,
            )

        if scope_type == "websocket":
            _ws_refusal_sent.set(True)
        await self._send_unauthorized(send, event_prefix)


def add_optional_basic_auth_middleware(app, settings) -> None:
    """Enable app-wide basic auth when configured via environment variables."""
    if not settings.basic_auth_enabled:
        return

    app.add_middleware(
        BasicAuthMiddleware,
        username=settings.basic_auth_username,
        password=settings.basic_auth_password,
    )
    _install_refused_handshake_filter()


@dataclass(frozen=True)
class _Origin:
    scheme: str
    host: str
    port: int


def parse_origin(value: str) -> _Origin | None:
    """Parse a browser Origin or an allowlist entry. None means unusable."""
    parts = urlsplit(value.strip())
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        return None
    if parts.username or parts.password or parts.query or parts.fragment:
        return None
    if parts.path not in {"", "/"}:
        return None
    try:
        host = parts.hostname.encode("idna").decode("ascii").lower().rstrip(".")
        port = parts.port
    except (UnicodeError, ValueError):
        return None
    if not host or "*" in host:
        return None
    if port is None:
        port = 443 if parts.scheme == "https" else 80
    return _Origin(parts.scheme, host, port)


def parse_allowed_origins(value: str) -> tuple[_Origin, ...]:
    """Parse MESHCORE_ALLOWED_ORIGINS. Raises ValueError on a bad entry."""
    origins: list[_Origin] = []
    for raw in value.split(","):
        item = raw.strip()
        if not item:
            continue
        origin = parse_origin(item)
        if origin is None:
            raise ValueError(
                "MESHCORE_ALLOWED_ORIGINS entries must be full origins such as "
                f"https://ha.example (got {item!r}). Wildcards are not allowed."
            )
        origins.append(origin)
    return tuple(origins)


def _parse_host_header(value: str) -> tuple[str, int | None] | None:
    """Return (hostname, port or None) from a Host or X-Forwarded-Host value."""
    text = value.strip().lower().rstrip(".")
    if not text:
        return None
    if text.startswith("["):
        end = text.find("]")
        if end == -1:
            return None
        host = text[1:end].rstrip(".")
        rest = text[end + 1 :]
        if rest == "":
            return host, None
        if not rest.startswith(":"):
            return None
        port_text = rest[1:]
    elif text.count(":") == 1:
        host, port_text = text.split(":", 1)
        host = host.rstrip(".")
    elif ":" in text:
        # Bare IPv6 without brackets (no port possible). Returned as-is; it only
        # ever matches an origin whose host is the same address.
        return text, None
    else:
        return text, None

    if not host:
        return None
    try:
        port = int(port_text)
    except ValueError:
        return None
    if not 0 < port < 65536:
        return None
    return host, port


def _origin_matches_host(origin: _Origin, host_header: str) -> bool:
    parsed = _parse_host_header(host_header)
    if parsed is None or parsed[0] != origin.host:
        return False
    port = parsed[1]
    if port is None:
        default_port = 443 if origin.scheme == "https" else 80
        return origin.port == default_port
    return origin.port == port


def _header_values(scope: dict[str, Any], name: bytes) -> list[str]:
    values: list[str] = []
    for key, value in scope.get("headers") or []:
        if key.lower() == name:
            values.append(value.decode("latin-1"))
    return values


def _first_header(scope: dict[str, Any], name: bytes) -> str | None:
    values = _header_values(scope, name)
    return values[0] if values else None


def _last_forwarded_host(scope: dict[str, Any]) -> str | None:
    """Last X-Forwarded-Host token. Proxies that append put their own host last."""
    parts: list[str] = []
    for value in _header_values(scope, b"x-forwarded-host"):
        parts.extend(part.strip() for part in value.split(","))
    parts = [part for part in parts if part]
    return parts[-1] if parts else None


def _is_internal_upstream(host_header: str | None) -> bool:
    """True when Host is one a reverse proxy uses, not the name the browser typed.

    Loopback covers Nginx's default proxy_pass to 127.0.0.1. A single DNS label
    covers a Docker service name. A public hostname or a LAN address is the
    browser-facing host, and a page can set X-Forwarded-Host itself, so those
    do not count.
    """
    if not host_header:
        return False
    parsed = _parse_host_header(host_header)
    if parsed is None:
        return False
    host = parsed[0]
    if host == "localhost":
        return True
    if "." not in host and ":" not in host:
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


class SameOriginMiddleware:
    """Reject cross-origin browser writes and WebSocket handshakes.

    The bundled frontend uses relative URLs, so it sends no cross-origin
    requests. Browsers attach Origin to unsafe requests and to WebSocket
    upgrades. When that origin is not this host, the request is refused with
    403. Clients that omit Origin (curl, scripts, Home Assistant) are allowed.

    X-Forwarded-Host is consulted only for loopback and single-label upstream
    hosts, or when trust_forwarded_host is set. Browsers can set that header on
    fetch(), so trusting it for a public Host would let another site through.
    """

    def __init__(
        self,
        app,
        *,
        allowed_origins: tuple[_Origin, ...] = (),
        trust_forwarded_host: bool = False,
    ) -> None:
        self.app = app
        self.allowed_origins = allowed_origins
        self.trust_forwarded_host = trust_forwarded_host

    def _origin_permitted(self, scope: dict[str, Any], origin: _Origin) -> bool:
        if origin in self.allowed_origins:
            return True
        host_header = _first_header(scope, b"host")
        if host_header and _origin_matches_host(origin, host_header):
            return True
        if self.trust_forwarded_host or _is_internal_upstream(host_header):
            forwarded = _last_forwarded_host(scope)
            if forwarded and _origin_matches_host(origin, forwarded):
                return True
        return False

    def _allows(self, scope: dict[str, Any]) -> bool:
        if scope["type"] == "http" and scope.get("method", "GET").upper() in _SAFE_HTTP_METHODS:
            return True
        raw_origin = _first_header(scope, b"origin")
        if raw_origin is None or not raw_origin.strip():
            return True
        origin = parse_origin(raw_origin)
        if origin is None:
            return False
        return self._origin_permitted(scope, origin)

    async def _send_forbidden(self, send, event_prefix: str) -> None:
        await send(
            {
                "type": f"{event_prefix}.response.start",
                "status": 403,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"cache-control", b"no-store"),
                    (b"content-length", str(len(_FORBIDDEN_BODY)).encode("ascii")),
                ],
            }
        )
        await send({"type": f"{event_prefix}.response.body", "body": _FORBIDDEN_BODY})

    async def __call__(self, scope, receive, send) -> None:
        scope_type = scope["type"]
        if scope_type not in {"http", "websocket"}:
            await self.app(scope, receive, send)
            return
        if self._allows(scope):
            await self.app(scope, receive, send)
            return
        logger.info(
            "Blocked cross-origin %s %s from %s",
            scope_type,
            scope.get("path", ""),
            _first_header(scope, b"origin"),
        )
        if scope_type == "websocket":
            _ws_refusal_sent.set(True)
        await self._send_forbidden(send, "http" if scope_type == "http" else "websocket.http")


class _AllowlistCORSMiddleware(CORSMiddleware):
    """CORS for allowlisted origins only.

    Starlette's CORSMiddleware still adds Access-Control-Allow-Credentials (and,
    on a refused preflight, Allow-Methods/Allow-Headers) for origins it does not
    allow. Browsers ignore those without Allow-Origin, but an origin that is not
    on the allowlist should get no CORS headers at all. Such requests skip CORS
    handling entirely and only gain ``Vary: Origin``, because the response for
    this URL does differ for an allowlisted origin.
    """

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        origin = Headers(scope=scope).get("origin")
        if origin is not None and self.is_allowed_origin(origin=origin):
            await super().__call__(scope, receive, send)
            return

        async def send_with_vary(message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).add_vary_header("Origin")
            await send(message)

        await self.app(scope, receive, send_with_vary)


def _origin_header_value(origin: _Origin) -> str:
    """The exact Origin header a browser sends for this origin."""
    default_port = 443 if origin.scheme == "https" else 80
    host = f"[{origin.host}]" if ":" in origin.host else origin.host
    port = "" if origin.port == default_port else f":{origin.port}"
    return f"{origin.scheme}://{host}{port}"


def parse_allowed_hosts(value: str) -> tuple[tuple[str, int | None], ...]:
    """Parse MESHCORE_ALLOWED_HOSTS: comma-separated host or host:port."""
    hosts: list[tuple[str, int | None]] = []
    for raw in value.split(","):
        token = raw.strip().lower()
        if not token:
            continue
        parsed = _parse_host_header(token)
        if parsed is None:
            raise ValueError(f"Invalid entry in MESHCORE_ALLOWED_HOSTS: {raw.strip()!r}")
        hosts.append(parsed)
    return tuple(hosts)


class AllowedHostsMiddleware:
    """Refuse requests whose Host header is not one this server answers to.

    Loopback hosts are always allowed, so health checks and a local browser
    keep working. Requests with no Host header (rare; HTTP/1.0 tools) pass.
    """

    def __init__(self, app, *, allowed_hosts: tuple[tuple[str, int | None], ...]) -> None:
        self.app = app
        self.allowed_hosts = allowed_hosts

    def _allows(self, scope: dict[str, Any]) -> bool:
        host_header = _first_header(scope, b"host")
        if not host_header:
            return True
        parsed = _parse_host_header(host_header.strip().lower())
        if parsed is None:
            return False
        host, port = parsed
        if host == "localhost":
            return True
        try:
            if ipaddress.ip_address(host).is_loopback:
                return True
        except ValueError:
            pass
        return any(
            host == allowed_host and (allowed_port is None or port == allowed_port)
            for allowed_host, allowed_port in self.allowed_hosts
        )

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] not in {"http", "websocket"} or self._allows(scope):
            await self.app(scope, receive, send)
            return
        logger.info("Blocked request for unknown host %s", _first_header(scope, b"host"))
        event_prefix = "http" if scope["type"] == "http" else "websocket.http"
        if scope["type"] == "websocket":
            _ws_refusal_sent.set(True)
        body = b'{"detail":"Unknown host"}'
        await send(
            {
                "type": f"{event_prefix}.response.start",
                "status": 421,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"cache-control", b"no-store"),
                    (b"content-length", str(len(body)).encode("ascii")),
                ],
            }
        )
        await send({"type": f"{event_prefix}.response.body", "body": body})


def add_same_origin_middleware(app, settings) -> None:
    """Install the outermost same-origin check. Call this after other middleware.

    Origins in MESHCORE_ALLOWED_ORIGINS also get CORS headers, so a page there
    can send JSON requests (which need a preflight) and read the responses.
    No other origin gets CORS headers.
    """
    allowed_origins = parse_allowed_origins(settings.allowed_origins)
    if allowed_origins:
        app.add_middleware(
            _AllowlistCORSMiddleware,
            allow_origins=[_origin_header_value(origin) for origin in allowed_origins],
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )
    app.add_middleware(
        SameOriginMiddleware,
        allowed_origins=allowed_origins,
        trust_forwarded_host=settings.trust_forwarded_host,
    )
    allowed_hosts = parse_allowed_hosts(settings.allowed_hosts)
    if allowed_hosts:
        # Outermost of all: a rebinding page never reaches the origin check.
        app.add_middleware(AllowedHostsMiddleware, allowed_hosts=allowed_hosts)
    _install_refused_handshake_filter()
