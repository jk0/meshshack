"""Attachments: upload a file to qu.ax, and show qu.ax pictures in the chat.

qu.ax serves a picture only to requests that come from its own pages, so the
browser cannot load one straight into the chat. The server fetches it instead
(and keeps a copy for a while), which also means qu.ax never sees who reads.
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
_HEADERS = {"User-Agent": "RemoteTerm", "Referer": f"{QUAX}/"}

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
    """Upload the request body as a file to qu.ax. Anyone with the link can open it."""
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
            response = await asyncio.to_thread(
                _post_to_quax, spool, _clean_filename(filename), content_type
            )
        except httpx.HTTPError as exc:
            logger.warning("Attachment upload failed: %s", exc)
            raise HTTPException(status_code=502, detail="Could not reach qu.ax") from exc

    url = _uploaded_url(response)
    if url is None:
        logger.warning("qu.ax refused upload (%s): %s", response.status_code, response.text[:200])
        raise HTTPException(status_code=502, detail="qu.ax refused the upload")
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
_fetching: dict[str, asyncio.Future[tuple[bytes, str] | None]] = {}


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


async def _fetch_picture(file_id: str) -> tuple[bytes, str] | None:
    """The picture behind qu.ax/<file_id>, or None when it is not one."""
    async with httpx.AsyncClient(timeout=_FETCH_TIMEOUT, headers=_HEADERS) as client:
        page = await client.get(f"{QUAX}/{file_id}")
        if page.status_code == 404:
            return None
        page.raise_for_status()
        # The share page names the raw file only for pictures.
        found = re.search(
            rf'property="og:image" content="{re.escape(QUAX)}/x/{file_id}\.([A-Za-z0-9]+)"',
            page.text,
        )
        ext = found.group(1) if found else ""
        media_type = _PICTURE_TYPES.get(ext.lower())
        if media_type is None:
            _remember_file(file_id, page.text)
            return None

        async with client.stream("GET", f"{QUAX}/x/{file_id}.{ext}") as raw:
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
            raise HTTPException(status_code=502, detail="Could not reach qu.ax") from exc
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

    cached, picture = _pictures.get(file_id)
    if not cached:
        pending = _fetching.get(file_id)
        if pending is None:
            pending = asyncio.get_running_loop().create_future()
            _fetching[file_id] = pending
            try:
                result = await _fetch_picture(file_id)
            except httpx.HTTPError as exc:
                logger.info("Could not fetch qu.ax/%s: %s", file_id, exc)
                pending.set_exception(
                    HTTPException(status_code=502, detail="Could not reach qu.ax")
                )
                pending.exception()  # the waiters, if any, re-raise it
            else:
                _pictures.put(file_id, result)
                pending.set_result(result)
            finally:
                _fetching.pop(file_id, None)
        picture = await pending

    if not picture:
        raise HTTPException(status_code=404, detail="Not a picture")
    body, media_type = picture
    return Response(
        content=body,
        media_type=media_type,
        headers={
            # A qu.ax file never changes; let the browser keep it.
            "Cache-Control": "private, max-age=604800, immutable",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )
