"""Unit tests for app.repositories.db using fakes (no real database)."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

import asyncpg
import pytest

from app.repositories import db


class FakeConn:
    def __init__(self, applied: list[str] | None = None, fail_on: str | None = None) -> None:
        self.calls: list[tuple[str, tuple]] = []
        self.applied = list(applied or [])
        self.fail_on = fail_on
        self.tx_count = 0

    async def execute(self, sql: str, *args):
        self.calls.append((sql, args))
        if self.fail_on and self.fail_on in sql:
            raise asyncpg.CheckViolationError("boom")

    async def fetch(self, sql: str, *args):
        return [{"filename": f} for f in self.applied]

    async def fetchval(self, sql: str, *args):
        return 1

    @asynccontextmanager
    async def transaction(self, **kwargs):
        self.tx_count += 1
        yield


class FakePool:
    def __init__(self, conn: FakeConn) -> None:
        self.conn = conn
        self.acquires = 0

    @asynccontextmanager
    async def acquire(self):
        self.acquires += 1
        yield self.conn


def _flaky(errors: list[Exception]):
    state = {"n": 0}

    async def func(conn):
        state["n"] += 1
        if errors:
            raise errors.pop(0)
        return "ok"

    return func, state


async def test_retries_transient_then_succeeds() -> None:
    pool = FakePool(FakeConn())
    func, state = _flaky([asyncpg.SerializationError(), asyncpg.DeadlockDetectedError()])
    assert await db.run_in_transaction(pool, func, backoff=0) == "ok"
    assert state["n"] == 3


async def test_retries_connection_error() -> None:
    pool = FakePool(FakeConn())
    func, state = _flaky([asyncpg.ConnectionDoesNotExistError()])
    assert await db.run_in_transaction(pool, func, backoff=0) == "ok"
    assert state["n"] == 2


async def test_no_retry_on_non_transient() -> None:
    pool = FakePool(FakeConn())
    func, state = _flaky([asyncpg.UniqueViolationError()])
    with pytest.raises(asyncpg.UniqueViolationError):
        await db.run_in_transaction(pool, func, backoff=0)
    assert state["n"] == 1


async def test_retry_limit_exhausted_reraises() -> None:
    pool = FakePool(FakeConn())
    func, state = _flaky([asyncpg.SerializationError() for _ in range(10)])
    with pytest.raises(asyncpg.SerializationError):
        await db.run_in_transaction(pool, func, retries=3, backoff=0)
    assert state["n"] == 4  # 1 attempt + 3 retries


def _write_migrations(tmp_path: Path) -> None:
    (tmp_path / "0002_b.sql").write_text("SELECT 2;")
    (tmp_path / "0001_a.sql").write_text("SELECT 1;")
    (tmp_path / "notes.txt").write_text("ignore")


async def test_migrations_applied_in_order_and_recorded(tmp_path: Path) -> None:
    _write_migrations(tmp_path)
    conn = FakeConn()
    applied = await db.run_migrations(FakePool(conn), tmp_path)
    assert applied == ["0001_a.sql", "0002_b.sql"]
    sqls = [c[0] for c in conn.calls]
    assert sqls.index("SELECT 1;") < sqls.index("SELECT 2;")
    inserts = [c[1][0] for c in conn.calls if c[0].startswith("INSERT INTO schema_migrations")]
    assert inserts == ["0001_a.sql", "0002_b.sql"]
    assert conn.tx_count == 2
    assert "pg_advisory_lock" in sqls[0] and "pg_advisory_unlock" in sqls[-1]


async def test_migrations_skip_applied(tmp_path: Path) -> None:
    _write_migrations(tmp_path)
    conn = FakeConn(applied=["0001_a.sql"])
    applied = await db.run_migrations(FakePool(conn), tmp_path)
    assert applied == ["0002_b.sql"]
    assert "SELECT 1;" not in [c[0] for c in conn.calls]


async def test_migration_failure_unlocks_and_stops(tmp_path: Path) -> None:
    _write_migrations(tmp_path)
    conn = FakeConn(fail_on="SELECT 1;")
    with pytest.raises(asyncpg.CheckViolationError):
        await db.run_migrations(FakePool(conn), tmp_path)
    sqls = [c[0] for c in conn.calls]
    assert "SELECT 2;" not in sqls
    assert "pg_advisory_unlock" in sqls[-1]


def test_discover_real_migrations_sorted() -> None:
    names = [p.name for p in db.discover_migrations()]
    assert names == sorted(names) and "0001_init.sql" in names


async def test_check_ready_true() -> None:
    assert await db.check_ready(FakePool(FakeConn())) is True


async def test_check_ready_false_on_error() -> None:
    class BadPool:
        @asynccontextmanager
        async def acquire(self):
            raise OSError("down")
            yield

    assert await db.check_ready(BadPool()) is False


async def test_check_ready_false_on_timeout() -> None:
    class SlowConn(FakeConn):
        async def fetchval(self, sql, *args):
            await asyncio.sleep(1)

    assert await db.check_ready(FakePool(SlowConn()), timeout=0.05) is False
