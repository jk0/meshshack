"""Database backups: list, take one now, download."""

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from app.repository import AppSettingsRepository
from app.services.backups import BackupFile, backup_path, create_backup, list_backups, prune_backups

router = APIRouter(prefix="/backups", tags=["backups"])


class BackupEntry(BaseModel):
    name: str
    size: int
    created_at: int


def _entry(backup: BackupFile) -> BackupEntry:
    return BackupEntry(name=backup.name, size=backup.size, created_at=backup.created_at)


@router.get("", response_model=list[BackupEntry])
async def get_backups() -> list[BackupEntry]:
    """Backups in data/backups, newest first."""
    return [_entry(b) for b in list_backups()]


@router.post("", response_model=BackupEntry)
async def post_backup() -> BackupEntry:
    """Take a backup now. It counts toward the kept number like a daily one."""
    try:
        made = await create_backup()
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    keep = (await AppSettingsRepository.get()).backup_keep
    if keep > 0:
        prune_backups(keep)
    return _entry(made)


@router.get("/{name}")
async def download_backup(name: str) -> FileResponse:
    """Download one backup file."""
    path = backup_path(name)
    if path is None:
        raise HTTPException(status_code=404, detail="Backup not found")
    return FileResponse(
        path,
        media_type="application/vnd.sqlite3",
        filename=path.name,
        headers={"Cache-Control": "no-store"},
    )
