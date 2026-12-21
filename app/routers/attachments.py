"""Attachments: upload a file to catbox.moe and return its link for a message."""

import asyncio
import logging
import re
import tempfile

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/attachments", tags=["attachments"])

CATBOX_API = "https://catbox.moe/user/api.php"
# Below catbox's 200 MB and Cloudflare's 100 MB request limit.
MAX_ATTACHMENT_BYTES = 95 * 1024 * 1024
_UPLOAD_TIMEOUT = httpx.Timeout(300.0, connect=15.0)
_CATBOX_URL = re.compile(r"^https://files\.catbox\.moe/[A-Za-z0-9]+(\.[A-Za-z0-9]+)?$")
_UNSAFE_NAME = re.compile(r"[^A-Za-z0-9._-]+")


class AttachmentUpload(BaseModel):
    url: str
    size: int


def _clean_filename(name: str) -> str:
    """Keep the extension catbox uses for the link; drop anything odd."""
    cleaned = _UNSAFE_NAME.sub("_", name.rsplit("/", 1)[-1].rsplit("\\", 1)[-1]).strip("._")
    return cleaned[:100] or "file"


def _post_to_catbox(spool, filename: str, content_type: str) -> httpx.Response:
    """The upload itself. Run off the event loop: a large file would stall the radio."""
    with httpx.Client(timeout=_UPLOAD_TIMEOUT) as client:
        return client.post(
            CATBOX_API,
            data={"reqtype": "fileupload"},
            files={"fileToUpload": (filename, spool, content_type)},
        )


@router.post("", response_model=AttachmentUpload)
async def upload_attachment(
    request: Request,
    filename: str = Query(min_length=1, max_length=255),
) -> AttachmentUpload:
    """Upload the request body as a file to catbox.moe. Anyone with the link can open it."""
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
                _post_to_catbox, spool, _clean_filename(filename), content_type
            )
        except httpx.HTTPError as exc:
            logger.warning("Attachment upload failed: %s", exc)
            raise HTTPException(status_code=502, detail="Could not reach catbox.moe") from exc

    url = response.text.strip()
    if response.status_code != 200 or not _CATBOX_URL.match(url):
        logger.warning("catbox.moe refused upload (%s): %s", response.status_code, url[:200])
        raise HTTPException(status_code=502, detail="catbox.moe refused the upload")
    return AttachmentUpload(url=url, size=size)
