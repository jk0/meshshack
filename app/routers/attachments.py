"""Attachments: upload a file to qu.ax or a host of your own, and show pictures in the chat.

qu.ax serves a picture only to requests that come from its own pages, so the
browser cannot load one straight into the chat. The server fetches it instead
(and keeps a copy for a while), which also means qu.ax never sees who reads.

Pictures on a host of the operator's own go through the server too, but only
from the origins its uploads ended up on, so a link in a message cannot make
the server fetch from anywhere else. A returned link is kept when it is on
that upload address (a file server on this network is fine) or on a public
address. Anything else is refused. A public one is fetched at the address it
resolved to, and a private one only while it is still the upload address.
"""

import asyncio
import html
import logging
import re
import tempfile
from collections import OrderedDict

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel

from app.models import FileHost
from app.public_address import NotPublic, UnknownHost, resolve_public_address
from app.repository import AppSettingsRepository

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/attachments", tags=["attachments"])

QUAX = "https://qu.ax"
QUAX_UPLOAD = f"{QUAX}/upload.php"
# Below qu.ax's 256 MB and Cloudflare's 100 MB request limit.
MAX_ATTACHMENT_BYTES = 95 * 1024 * 1024
MAX_PICTURE_BYTES = 20 * 1024 * 1024
PICTURE_CACHE_BYTES = 128 * 1024 * 1024
_UPLOAD_TIMEOUT = httpx.Timeout(300.0, connect=15.0)
_FETCH_TIMEOUT = httpx.Timeout(30.0, connect=10.0)
_HEADERS = {"User-Agent": "MeshShack", "Referer": f"{QUAX}/"}

FILE_ID = re.compile(r"^[A-Za-z0-9]{1,32}$")
_QUAX_LINK = re.compile(r"^https://qu\.ax/([A-Za-z0-9]{1,32})$")
_PICTURE_TYPES = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "gif": "image/gif",
    "webp": "image/webp",
    "avif": "image/avif",
}
# A mesh message has room for little more than this.
MAX_LINK_LENGTH = 120
MAX_ORIGINS = 10
_UNSAFE_NAME = re.compile(r"[^A-Za-z0-9._-]+")


class AttachmentUpload(BaseModel):
    url: str
    size: int


def _clean_filename(name: str) -> str:
    """Keep the extension qu.ax uses to know the file type; drop anything odd."""
    cleaned = _UNSAFE_NAME.sub("_", name.rsplit("/", 1)[-1].rsplit("\\", 1)[-1]).strip("._")
    return cleaned[:100] or "file"


def _post_to_quax(spool, filename: str, content_type: str) -> httpx.Response:
    """The upload itself. Run off the event loop: a large file would stall the radio."""
    with httpx.Client(timeout=_UPLOAD_TIMEOUT, headers=_HEADERS) as client:
        return client.post(
            QUAX_UPLOAD,
            data={"expiry": "-1"},  # keep it: links in old messages keep working
            files={"files[]": (filename, spool, content_type)},
        )


def _post_to_host(host: FileHost, spool, filename: str, content_type: str) -> httpx.Response:
    headers = {"User-Agent": "MeshShack"}
    if host.authorization:
        headers["Authorization"] = host.authorization
    with httpx.Client(timeout=_UPLOAD_TIMEOUT, headers=headers) as client:
        return client.post(host.upload_url, files={host.field: (filename, spool, content_type)})


def _hosted_url(response: httpx.Response) -> str | None:
    """The link in a host's answer: plain text, or one of the usual JSON shapes."""
    if not response.is_success:
        return None
    try:
        body = response.json()
    except ValueError:
        body = response.text.strip().split("\n", 1)[0].strip()
    while isinstance(body, (dict, list)):
        if isinstance(body, list):
            body = body[0] if body else None
        else:
            body = next((body[k] for k in ("url", "link", "files", "data") if body.get(k)), None)
    if not isinstance(body, str) or not re.fullmatch(r"https?://[^\s<>\"]+", body):
        return None
    return body


def _origin(url: str) -> str | None:
    try:
        parsed = httpx.URL(url)
    except httpx.InvalidURL:
        return None
    if parsed.scheme not in ("http", "https") or not parsed.host or parsed.userinfo:
        return None
    return f"{parsed.scheme}://{parsed.netloc.decode('ascii')}"


async def _file_host() -> FileHost:
    return (await AppSettingsRepository.get()).file_host


def _port(url: httpx.URL) -> int | None:
    try:
        if url.port is not None:
            return url.port
    except ValueError:
        return None
    if url.scheme == "https":
        return 443
    if url.scheme == "http":
        return 80
    return None


async def _on_public_address(url: str) -> bool:
    """True when every address of this link's host is on the public internet."""
    parsed = httpx.URL(url)
    port = _port(parsed)
    if not parsed.host or port is None:
        return False
    try:
        await resolve_public_address(parsed.host, port)
    except NotPublic:
        return False
    return True


async def _remember_origin(url: str) -> None:
    """Pictures from where uploads end up show in the chat, also after a change of host."""
    host = await _file_host()
    origin = _origin(url)
    if origin and origin not in host.origins:
        origins = [origin, *host.origins][:MAX_ORIGINS]
        await AppSettingsRepository.update(
            file_host=host.model_copy(update={"origins": origins}).model_dump()
        )


def _uploaded_url(response: httpx.Response) -> str | None:
    if response.status_code != 200:
        return None
    try:
        body = response.json()
        url = body["files"][0]["url"] if body.get("success") else None
    except (ValueError, KeyError, IndexError, TypeError, AttributeError):
        return None
    return url if isinstance(url, str) and _QUAX_LINK.match(url) else None


@router.post("", response_model=AttachmentUpload)
async def upload_attachment(
    request: Request,
    filename: str = Query(min_length=1, max_length=255),
) -> AttachmentUpload:
    """Upload the request body to the chosen file host. Anyone with the link can open it."""
    host = await _file_host()
    name = httpx.URL(host.upload_url).host if host.upload_url else "qu.ax"
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_ATTACHMENT_BYTES:
        raise HTTPException(status_code=413, detail="File is larger than 95 MB")

    content_type = request.headers.get("content-type") or "application/octet-stream"
    with tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024) as spool:
        size = 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > MAX_ATTACHMENT_BYTES:
                raise HTTPException(status_code=413, detail="File is larger than 95 MB")
            spool.write(chunk)
        if size == 0:
            raise HTTPException(status_code=400, detail="File is empty")
        spool.seek(0)

        try:
            clean_name = _clean_filename(filename)
            if host.upload_url:
                response = await asyncio.to_thread(
                    _post_to_host, host, spool, clean_name, content_type
                )
            else:
                response = await asyncio.to_thread(_post_to_quax, spool, clean_name, content_type)
        except httpx.HTTPError as exc:
            logger.warning("Attachment upload failed: %s", exc)
            raise HTTPException(status_code=422, detail=f"Could not reach {name}") from exc

    url = _hosted_url(response) if host.upload_url else _uploaded_url(response)
    if url is None:
        logger.warning(
            "%s refused upload (%s): %s", name, response.status_code, response.text[:200]
        )
        why = f" (HTTP {response.status_code})" if host.upload_url else ""
        raise HTTPException(status_code=422, detail=f"{name} refused the upload{why}")
    if len(url) > MAX_LINK_LENGTH:
        raise HTTPException(
            status_code=422, detail=f"The link from {name} is too long for a mesh message"
        )
    if host.upload_url:
        # The file is already stored. A link that is neither this host nor a
        # public address must not go into the mesh message, or into the list
        # of places pictures are fetched from.
        if _origin(url) != _origin(host.upload_url) and not await _on_public_address(url):
            raise HTTPException(
                status_code=422, detail=f"The link from {name} is not on a public address"
            )
        await _remember_origin(url)
    return AttachmentUpload(url=url, size=size)


class _PictureCache:
    """The newest pictures fetched, by file id, up to a total size.

    A file that turned out not to be a picture is remembered as None, so a
    PDF link in an open conversation is not looked up again on every render.
    """

    def __init__(self, max_bytes: int):
        self._max = max_bytes
        self._size = 0
        self._items: OrderedDict[str, tuple[bytes, str] | None] = OrderedDict()

    def get(self, file_id: str) -> tuple[bool, tuple[bytes, str] | None]:
        """Whether it is cached, and the picture (None: not a picture)."""
        if file_id not in self._items:
            return False, None
        self._items.move_to_end(file_id)
        return True, self._items[file_id]

    def put(self, file_id: str, picture: tuple[bytes, str] | None) -> None:
        old = self._items.pop(file_id, None)
        if old:
            self._size -= len(old[0])
        self._items[file_id] = picture
        self._size += len(picture[0]) if picture else 0
        while self._size > self._max or len(self._items) > 4096:
            _, dropped = self._items.popitem(last=False)
            self._size -= len(dropped[0]) if dropped else 0

    def clear(self) -> None:
        self._items.clear()
        self._size = 0


_pictures = _PictureCache(PICTURE_CACHE_BYTES)
_fetching: dict[str, asyncio.Task[tuple[bytes, str] | None]] = {}


# "name - 217.26 KB" on the share page of a file that is not a picture.
_SHARE_DESCRIPTION = re.compile(r'property="og:description" content="([^"]*)"')
_NAME_AND_SIZE = re.compile(r"^(.+) - (\d[\d.,]* ?[KMGT]?i?B|\d+ bytes)$", re.IGNORECASE)
_files: OrderedDict[str, "AttachmentInfo"] = OrderedDict()


class AttachmentInfo(BaseModel):
    name: str
    size: str


def _remember_file(file_id: str, page: str) -> None:
    """Keep the name and size a share page gives for a file."""
    described = _SHARE_DESCRIPTION.search(page)
    parts = _NAME_AND_SIZE.match(html.unescape(described.group(1))) if described else None
    if parts is None:
        return
    _files[file_id] = AttachmentInfo(name=parts.group(1)[:200], size=parts.group(2))
    while len(_files) > 4096:
        _files.popitem(last=False)


def _raise_if_passing(response: httpx.Response) -> None:
    """Raise for an error that may be gone next time, so it is not kept as "not a picture"."""
    if response.status_code in (408, 425, 429) or response.status_code >= 500:
        response.raise_for_status()


async def _fetch_picture(file_id: str) -> tuple[bytes, str] | None:
    """The picture behind qu.ax/<file_id>, or None when it is not one."""
    async with httpx.AsyncClient(timeout=_FETCH_TIMEOUT, headers=_HEADERS) as client:
        page = await client.get(f"{QUAX}/{file_id}")
        if page.status_code == 404:
            return None
        page.raise_for_status()
        # The share page names the raw file only for pictures.
        found = re.search(
            rf'property="og:image" content="{re.escape(QUAX)}/x/{re.escape(file_id)}\.([A-Za-z0-9]+)"',
            page.text,
        )
        ext = found.group(1) if found else ""
        media_type = _PICTURE_TYPES.get(ext.lower())
        if media_type is None:
            _remember_file(file_id, page.text)
            return None

        async with client.stream("GET", f"{QUAX}/x/{file_id}.{ext}") as raw:
            _raise_if_passing(raw)
            if raw.status_code != 200 or not raw.headers.get("content-type", "").startswith(
                "image/"
            ):
                return None
            body = bytearray()
            async for chunk in raw.aiter_bytes():
                body += chunk
                if len(body) > MAX_PICTURE_BYTES:
                    return None
    return bytes(body), media_type


async def _hosted_request(url: str) -> tuple[httpx.URL, dict[str, str], dict[str, str]]:
    """Where to fetch a picture, and the name to keep on the Host header.

    The current upload address is used as written, so a file server on this
    network still works. Any other remembered origin has to be public, and
    the connection goes to the address that was just checked.
    """
    parsed = httpx.URL(url)
    host = await _file_host()
    if host.upload_url and _origin(url) == _origin(host.upload_url):
        return parsed, {}, {}
    port = _port(parsed)
    if not parsed.host or port is None:
        raise NotPublic("bad host")
    address = await resolve_public_address(parsed.host, port)
    # netloc keeps a port that is not the usual one.
    return (
        parsed.copy_with(host=address),
        {"Host": parsed.netloc.decode("ascii")},
        {"sni_hostname": parsed.raw_host.decode("ascii")},
    )


async def _fetch_hosted_picture(url: str) -> tuple[bytes, str] | None:
    """The picture at a link on the operator's own host, or None when it is not one."""
    target, headers, extensions = await _hosted_request(url)
    async with httpx.AsyncClient(
        timeout=_FETCH_TIMEOUT,
        headers={"User-Agent": "MeshShack"},
        trust_env=False,  # a proxy would connect on its own terms
        follow_redirects=False,
    ) as client:
        async with client.stream(
            "GET", target, headers=headers, extensions=extensions or None
        ) as raw:
            _raise_if_passing(raw)
            media_type = raw.headers.get("content-type", "").split(";")[0].strip().lower()
            if raw.status_code != 200 or media_type not in _PICTURE_TYPES.values():
                return None
            body = bytearray()
            async for chunk in raw.aiter_bytes():
                body += chunk
                if len(body) > MAX_PICTURE_BYTES:
                    return None
    return bytes(body), media_type


async def _fetch_and_keep(key: str) -> tuple[bytes, str] | None:
    """``key`` is a qu.ax file id, or a link on the operator's own host."""
    # NotPublic is left to the caller: a refused address is not cached as "not a picture".
    picture = await (_fetch_picture(key) if "/" not in key else _fetch_hosted_picture(key))
    _pictures.put(key, picture)
    return picture


@router.get("/qu.ax/{file_id}/info", response_model=AttachmentInfo)
async def get_file_info(file_id: str) -> AttachmentInfo:
    """Name and size of a qu.ax file that is not a picture."""
    if not FILE_ID.match(file_id):
        raise HTTPException(status_code=404, detail="Not a qu.ax file")
    if file_id not in _files:
        try:
            async with httpx.AsyncClient(timeout=_FETCH_TIMEOUT, headers=_HEADERS) as client:
                page = await client.get(f"{QUAX}/{file_id}")
        except httpx.HTTPError as exc:
            raise HTTPException(status_code=422, detail="Could not reach qu.ax") from exc
        if page.status_code == 200:
            _remember_file(file_id, page.text)
    if file_id not in _files:
        raise HTTPException(status_code=404, detail="No details for this file")
    return _files[file_id]


@router.get("/qu.ax/{file_id}")
async def get_picture(file_id: str) -> Response:
    """A qu.ax picture for the chat; 404 when the file is not a picture."""
    if not FILE_ID.match(file_id):
        raise HTTPException(status_code=404, detail="Not a qu.ax file")
    return await _picture_response(file_id)


@router.get("/hosted")
async def get_hosted_picture(url: str = Query(max_length=300)) -> Response:
    """A picture from the operator's own file host; 404 for any other link."""
    if _origin(url) not in (await _file_host()).origins:
        raise HTTPException(status_code=404, detail="Not on your file host")
    return await _picture_response(url)


async def _picture_response(file_id: str) -> Response:
    cached, picture = _pictures.get(file_id)
    if not cached:
        fetch = _fetching.get(file_id)
        if fetch is None:
            # A task of its own: whoever asked first may go away, the others still wait.
            fetch = asyncio.create_task(_fetch_and_keep(file_id))
            _fetching[file_id] = fetch
            fetch.add_done_callback(lambda _: _fetching.pop(file_id, None))
        try:
            picture = await asyncio.shield(fetch)
        except UnknownHost:
            raise HTTPException(status_code=422, detail="Could not find the file host") from None
        except NotPublic:
            raise HTTPException(status_code=404, detail="Not on your file host") from None
        except httpx.HTTPError as exc:
            logger.info("Could not fetch %s: %s", file_id, exc)
            raise HTTPException(
                status_code=422,
                detail=f"Could not reach {'the file host' if '/' in file_id else 'qu.ax'}",
            ) from exc

    if not picture:
        raise HTTPException(status_code=404, detail="Not a picture")
    body, media_type = picture
    return Response(
        content=body,
        media_type=media_type,
        headers={
            # An uploaded file never changes; let the browser keep it.
            "Cache-Control": "private, max-age=604800, immutable",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )
