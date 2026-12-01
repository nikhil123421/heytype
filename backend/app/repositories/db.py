"""Database access: asyncpg pool, transaction helper, migration runner.

Connection note (design, "Deployment Architecture"): ``DATABASE_URL`` must be a
Supabase direct connection or the session-mode pooler. The transaction-mode
pooler (PgBouncer, port 6543) is unsuitable: it breaks ``SELECT ... FOR UPDATE``
held across statements and asyncpg's prepared-statement cache.

Requirements 34.1, 34.6, 26.10, 38.3, 38.4.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import sys
from pathlib import Path
from typing import Any, Awaitable, Callable, Mapping, TypeVar
from urllib.parse import urlparse

import asyncpg

logger = logging.getLogger("hextype.db")

T = TypeVar("T")

MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "migrations"
_MIGRATION_NAME = re.compile(r"^\d{4}_.+\.sql$")
# Arbitrary constant key for the migration advisory lock.
MIGRATION_LOCK_KEY = 0x48455854_59504501 & 0x7FFFFFFFFFFFFFFF

TRANSIENT_SQLSTATES = frozenset({"40001", "40P01"})  # serialization_failure, deadlock_detected
DEFAULT_RETRIES = 3
BACKOFF_BASE_SECONDS = 0.05


async def create_pool(dsn: str, *, min_size: int = 1, max_size: int = 10) -> asyncpg.Pool:
    """Create the asyncpg pool from ``DATABASE_URL`` (direct or session-mode)."""
    try:
        port = urlparse(dsn).port
    except ValueError:
        port = None
    if port == 6543:
        logger.warning(
            "DATABASE_URL uses port 6543 (transaction-mode pooler); use a direct or "
            "session-mode connection"
        )
    return await asyncpg.create_pool(dsn, min_size=min_size, max_size=max_size)


def is_transient_error(exc: BaseException) -> bool:
    """True for serialization failures, deadlocks and connection-level errors."""
    if getattr(exc, "sqlstate", None) in TRANSIENT_SQLSTATES:
        return True
    return isinstance(
        exc,
        (
            asyncpg.PostgresConnectionError,
            asyncpg.InterfaceError,
            ConnectionError,
        ),
    )


async def run_in_transaction(
    pool: Any,
    func: Callable[[Any], Awaitable[T]],
    *,
    retries: int = DEFAULT_RETRIES,
    isolation: str = "read_committed",
    backoff: float = BACKOFF_BASE_SECONDS,
) -> T:
    """Run ``func(conn)`` inside a transaction, retrying transient errors.

    Each attempt uses a fresh connection and transaction. After the first
    attempt, up to ``retries`` retries are made (Req 26.10: "retry up to 3
    times"). Non-transient errors, and the last transient error once retries
    are exhausted, propagate. Default isolation is READ COMMITTED; callers take
    explicit row locks (``SELECT ... FOR UPDATE``) as the design prescribes.
    """
    attempt = 0
    while True:
        try:
            async with pool.acquire() as conn:
                async with conn.transaction(isolation=isolation):
                    return await func(conn)
        except Exception as exc:
            if not is_transient_error(exc) or attempt >= retries:
                raise
            attempt += 1
            logger.warning(
                "Transient database error (%s), retry %d of %d",
                type(exc).__name__, attempt, retries,
            )
            await asyncio.sleep(backoff * (2 ** (attempt - 1)))


def discover_migrations(directory: Path = MIGRATIONS_DIR) -> list[Path]:
    """Migration files ``NNNN_*.sql`` in lexical order."""
    return sorted(
        (p for p in directory.iterdir() if p.is_file() and _MIGRATION_NAME.match(p.name)),
        key=lambda p: p.name,
    )


async def run_migrations(pool: Any, directory: Path = MIGRATIONS_DIR) -> list[str]:
    """Apply unapplied migrations in order; return the filenames applied.

    Holds a Postgres advisory lock for the whole run so concurrent processes
    never migrate at the same time. Each file runs in its own transaction
    together with its ``schema_migrations`` record.
    """
    files = discover_migrations(directory)
    applied_now: list[str] = []
    async with pool.acquire() as conn:
        await conn.execute("SELECT pg_advisory_lock($1)", MIGRATION_LOCK_KEY)
        try:
            await conn.execute(
                "CREATE TABLE IF NOT EXISTS schema_migrations ("
                "filename text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
            )
            rows = await conn.fetch("SELECT filename FROM schema_migrations")
            done = {r["filename"] for r in rows}
            for path in files:
                if path.name in done:
                    continue
                sql = path.read_text(encoding="utf-8")
                async with conn.transaction():
                    await conn.execute(sql)
                    await conn.execute(
                        "INSERT INTO schema_migrations (filename) VALUES ($1)", path.name
                    )
                applied_now.append(path.name)
                logger.info("Applied migration %s", path.name)
        finally:
            await conn.execute("SELECT pg_advisory_unlock($1)", MIGRATION_LOCK_KEY)
    return applied_now


async def missing_migrations(pool: Any, directory: Path = MIGRATIONS_DIR) -> list[str]:
    """Migration files not recorded in ``schema_migrations`` (check only, never applies)."""
    files = [p.name for p in discover_migrations(directory)]
    async with pool.acquire() as conn:
        exists = await conn.fetchval("SELECT to_regclass('public.schema_migrations') IS NOT NULL")
        if not exists:
            return files
        rows = await conn.fetch("SELECT filename FROM schema_migrations")
    done = {r["filename"] for r in rows}
    return [f for f in files if f not in done]


async def check_ready(pool: Any, timeout: float = 2.0) -> bool:
    """Database connectivity check for ``/ready`` (Req 38.3, 38.4).

    Runs ``SELECT 1`` bounded by ``timeout`` seconds. Returns False on timeout
    or error and logs the cause (the logging filter redacts secrets).
    """

    async def _probe() -> None:
        async with pool.acquire() as conn:
            await conn.fetchval("SELECT 1")

    try:
        await asyncio.wait_for(_probe(), timeout=timeout)
        return True
    except asyncio.TimeoutError:
        logger.error("Readiness check failed: database timed out after %.1fs", timeout)
    except Exception as exc:
        logger.error("Readiness check failed: %s: %s", type(exc).__name__, exc)
    return False


async def load_config_overrides(pool: Any) -> Mapping[str, Any]:
    """Read ``app_config`` rows as a flat key -> value mapping (JSONB decoded)."""
    async with pool.acquire() as conn:
        rows = await conn.fetch("SELECT key, value FROM app_config")
    out: dict[str, Any] = {}
    for r in rows:
        value = r["value"]
        out[r["key"]] = json.loads(value) if isinstance(value, str) else value
    return out


async def _cli(argv: list[str]) -> int:
    from app.config import Settings

    if argv[:1] != ["migrate"]:
        print("usage: python -m app.repositories.db migrate", file=sys.stderr)
        return 2
    settings = Settings()
    settings.validate_required()
    pool = await create_pool(settings.DATABASE_URL)
    try:
        applied = await run_migrations(pool)
    finally:
        await pool.close()
    print(f"applied {len(applied)} migration(s)")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(_cli(sys.argv[1:])))
