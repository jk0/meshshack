"""Database backups: a daily snapshot next to the database, plus on demand.

Snapshots use SQLite's online backup, so they are consistent while the app
keeps writing. They live in `backups/` beside the database file (the data
volume in Docker) as `meshcore-YYYYMMDD-HHMMSS.db`. The newest
`backup_keep` are kept; 0 turns the daily snapshot off (a manual one is
still allowed).
"""

import asyncio
import logging
import re
import time
from dataclasses import dataclass
from pathlib import Path

import aiosqlite

from app.database import db
from app.repository import AppSettingsRepository

logger = logging.getLogger(__name__)

CHECK_INTERVAL_SECONDS = 60 * 60
STARTUP_DELAY_SECONDS = 10 * 60
BACKUP_EVERY_SECONDS = 24 * 60 * 60
BACKUP_NAME_RE = re.compile(r"^meshcore-\d{8}-\d{6}\.db$")


@dataclass(frozen=True)
class BackupFile:
    name: str
    size: int
    created_at: int


def backup_dir() -> Path:
    return Path(db.db_path).resolve().parent / "backups"


def list_backups() -> list[BackupFile]:
    """Backups on disk, newest first."""
    directory = backup_dir()
    if not directory.is_dir():
        return []
    found = []
    for path in directory.iterdir():
        if BACKUP_NAME_RE.match(path.name) and path.is_file():
            stat = path.stat()
            found.append(BackupFile(path.name, stat.st_size, int(stat.st_mtime)))
    return sorted(found, key=lambda b: b.name, reverse=True)


def backup_path(name: str) -> Path | None:
    """The file for a backup name, or None if the name is not one of ours."""
    # Looked up among the files there, so a name can never lead anywhere else.
    return next((backup_dir() / b.name for b in list_backups() if b.name == name), None)


async def create_backup(now: float | None = None) -> BackupFile:
    """Write a consistent snapshot of the live database."""
    if db.db_path == ":memory:":
        raise RuntimeError("An in-memory database cannot be backed up")
    directory = backup_dir()
    directory.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S", time.localtime(time.time() if now is None else now))
    final = directory / f"meshcore-{stamp}.db"
    partial = final.with_suffix(".db.partial")
    target = await aiosqlite.connect(partial)
    try:
        try:
            async with db.readonly() as source:
                await source.backup(target)
        finally:
            await target.close()
        partial.replace(final)
    except Exception:
        partial.unlink(missing_ok=True)
        raise
    stat = final.stat()
    logger.info("Database backed up to %s (%d bytes)", final, stat.st_size)
    return BackupFile(final.name, stat.st_size, int(stat.st_mtime))


def prune_backups(keep: int) -> list[str]:
    """Delete all but the newest `keep` backups; returns the deleted names."""
    removed = []
    for old in list_backups()[max(keep, 0) :]:
        try:
            (backup_dir() / old.name).unlink()
            removed.append(old.name)
        except OSError as exc:
            logger.warning("Could not remove old backup %s: %s", old.name, exc)
    return removed


class BackupMonitor:
    def __init__(self) -> None:
        self._task: asyncio.Task | None = None

    async def check_once(self, now: float | None = None) -> BackupFile | None:
        """Take the daily snapshot if one is due; prune to the setting."""
        keep = (await AppSettingsRepository.get()).backup_keep
        if keep <= 0:
            return None
        now = time.time() if now is None else now
        newest = next(iter(list_backups()), None)
        made = None
        if newest is None or now - newest.created_at >= BACKUP_EVERY_SECONDS:
            made = await create_backup(now)
        prune_backups(keep)
        return made

    async def _loop(self) -> None:
        await asyncio.sleep(STARTUP_DELAY_SECONDS)
        while True:
            try:
                await self.check_once()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Daily database backup failed")
            await asyncio.sleep(CHECK_INTERVAL_SECONDS)

    def start(self) -> None:
        if db.db_path == ":memory:":
            return
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self._task is None:
            return
        self._task.cancel()
        try:
            await self._task
        except asyncio.CancelledError:
            pass
        self._task = None


backup_monitor = BackupMonitor()
