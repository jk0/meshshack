"""Database backups: snapshot, daily schedule, pruning, download."""

import sqlite3

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.database import Database
from app.repository import settings as settings_repo
from app.services import backups


@pytest.fixture
async def file_db(tmp_path, monkeypatch):
    database = Database(str(tmp_path / "meshcore.db"))
    await database.connect()
    monkeypatch.setattr(backups, "db", database)
    monkeypatch.setattr(settings_repo, "db", database)
    yield database
    await database.disconnect()


async def test_backup_is_a_consistent_copy(file_db):
    async with file_db.tx() as conn:
        await conn.execute("UPDATE app_settings SET favorite_quiet_hours = 5")

    made = await backups.create_backup(now=1_766_000_000)

    path = backups.backup_dir() / made.name
    assert backups.BACKUP_NAME_RE.match(made.name)
    with sqlite3.connect(path) as copy:
        assert copy.execute("SELECT favorite_quiet_hours FROM app_settings").fetchone() == (5,)
    assert not list(backups.backup_dir().glob("*.partial"))


async def test_daily_backup_runs_when_due_and_prunes(file_db):
    monitor = backups.BackupMonitor()
    day = 24 * 60 * 60
    start = 1_766_000_000
    async with file_db.tx() as conn:
        await conn.execute("UPDATE app_settings SET backup_keep = 2")

    assert await monitor.check_once(now=start) is not None
    # Not due again within a day (the snapshot's own mtime is "now" on disk,
    # so check against the real clock instead of the fake one).
    assert await monitor.check_once() is None
    for offset in (1, 2, 3):
        await backups.create_backup(now=start + offset * day)
    await monitor.check_once()
    assert len(backups.list_backups()) == 2


async def test_zero_keep_turns_daily_backups_off(file_db):
    async with file_db.tx() as conn:
        await conn.execute("UPDATE app_settings SET backup_keep = 0")
    assert await backups.BackupMonitor().check_once() is None
    assert backups.list_backups() == []


async def test_download_only_serves_backup_names(file_db):
    from app.routers import backups as backups_router

    app = FastAPI()
    app.include_router(backups_router.router, prefix="/api")
    made = await backups.create_backup()
    client = TestClient(app)

    listed = client.get("/api/backups").json()
    assert [b["name"] for b in listed] == [made.name]
    response = client.get(f"/api/backups/{made.name}")
    assert response.status_code == 200
    assert response.content.startswith(b"SQLite format 3")
    assert client.get("/api/backups/..%2Fmeshcore.db").status_code == 404
    assert client.get("/api/backups/meshcore.db").status_code == 404
