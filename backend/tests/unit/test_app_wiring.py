"""Final app wiring (task 12.3)."""

from __future__ import annotations

from contextlib import asynccontextmanager

import pytest
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient

from app.api.errors import install_error_handlers

DB_URL = "postgresql://user:pw@localhost:5432/db"


class _Conn:
    async def fetchval(self, *_a):
        return 1

    async def fetch(self, *_a):
        return []


class _Pool:
    closed = False

    @asynccontextmanager
    async def acquire(self):
        yield _Conn()

    async def close(self):
        self.closed = True


def test_routes_present() -> None:
    from app.main import app

    paths = set(app.openapi()["paths"])
    for p in (
        "/api/register", "/api/me", "/api/shop", "/api/inventory", "/api/purchases",
        "/api/stats", "/api/matches", "/health", "/ready",
    ):
        assert p in paths


def test_cors_has_no_wildcard() -> None:
    from app.main import app

    cors = [m for m in app.user_middleware if m.cls is CORSMiddleware]
    assert len(cors) == 1
    assert "*" not in cors[0].kwargs["allow_origins"]


def test_generic_500_hides_internals() -> None:
    app = FastAPI()
    install_error_handlers(app)

    @app.get("/boom")
    async def boom():
        raise RuntimeError("secret detail postgresql://u:p@h/d")

    r = TestClient(app, raise_server_exceptions=False).get("/boom")
    assert r.status_code == 500
    assert r.json() == {"error_code": "internal_error", "message": "Something went wrong."}


async def test_lifespan_builds_services_and_registers_events(monkeypatch: pytest.MonkeyPatch) -> None:
    import app.main as main
    from app.repositories import matches_repo

    pool = _Pool()

    async def fake_create_pool(_dsn):
        return pool

    async def none(*_a, **_k):
        return {}

    async def no_missing(_p):
        return []

    async def passages(_p):
        return [("p1", "some passage text " * 250)]

    async def no_unpaid(*_a, **_k):
        return []

    monkeypatch.setenv("DATABASE_URL", DB_URL)
    monkeypatch.setenv("TOKEN_HASH_KEY", "k" * 32)
    monkeypatch.delenv("HEXTYPE_SKIP_DB", raising=False)
    monkeypatch.setattr(main, "create_pool", fake_create_pool)
    monkeypatch.setattr(main, "load_config_overrides", none)
    monkeypatch.setattr(main, "missing_migrations", no_missing)
    monkeypatch.setattr(main, "load_passages", passages)
    monkeypatch.setattr(matches_repo, "list_unpaid_match_ids", no_unpaid)

    async with main.lifespan(main.app):
        st = main.app.state
        assert st.ready is True
        for name in (
            "economy_service", "match_service", "power_service", "room_service",
            "background_jobs", "auth_service", "address_limiter", "db_pool", "game_config",
        ):
            assert getattr(st, name) is not None
        assert st.background_jobs._started is True
        assert st.room_service.registry.rooms == {}  # Req 39.1
        events = set(main.sio.handlers["/"])
        for ev in (
            "create_room", "join_room", "leave_room", "toggle_ready", "request_rematch",
            "keystroke", "resync", "activate_power", "purchase",
        ):
            assert ev in events
        jobs = st.background_jobs
    assert jobs._started is False
    assert pool.closed is True


async def test_refuses_to_start_when_library_too_short(monkeypatch: pytest.MonkeyPatch) -> None:
    import app.main as main
    from app.domain.text_stream import LibraryTooShort

    pool = _Pool()

    async def fake_create_pool(_dsn):
        return pool

    async def empty(*_a, **_k):
        return {}

    async def no_missing(_p):
        return []

    async def short(_p):
        return [("p1", "too short")]

    monkeypatch.setenv("DATABASE_URL", DB_URL)
    monkeypatch.setenv("TOKEN_HASH_KEY", "k" * 32)
    monkeypatch.delenv("HEXTYPE_SKIP_DB", raising=False)
    monkeypatch.setattr(main, "create_pool", fake_create_pool)
    monkeypatch.setattr(main, "load_config_overrides", empty)
    monkeypatch.setattr(main, "missing_migrations", no_missing)
    monkeypatch.setattr(main, "load_passages", short)
    with pytest.raises(LibraryTooShort):
        async with main.lifespan(main.app):
            pass
    assert pool.closed is True


async def test_not_ready_when_migrations_missing(monkeypatch: pytest.MonkeyPatch) -> None:
    import app.main as main
    from app.repositories import matches_repo

    async def fake_create_pool(_dsn):
        return _Pool()

    async def empty(*_a, **_k):
        return {}

    async def missing(_p):
        return ["0001_init.sql"]

    async def no_unpaid(*_a, **_k):
        return []

    monkeypatch.setenv("DATABASE_URL", DB_URL)
    monkeypatch.setenv("TOKEN_HASH_KEY", "k" * 32)
    monkeypatch.delenv("HEXTYPE_SKIP_DB", raising=False)
    monkeypatch.setattr(main, "create_pool", fake_create_pool)
    monkeypatch.setattr(main, "load_config_overrides", empty)
    monkeypatch.setattr(main, "missing_migrations", missing)
    monkeypatch.setattr(matches_repo, "list_unpaid_match_ids", no_unpaid)
    async with main.lifespan(main.app):
        assert main.app.state.ready is False


def test_ready_503_in_skip_db_mode(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.main import app

    monkeypatch.setenv("DATABASE_URL", DB_URL)
    monkeypatch.setenv("TOKEN_HASH_KEY", "k" * 32)
    monkeypatch.setenv("HEXTYPE_SKIP_DB", "1")
    with TestClient(app) as c:
        assert c.get("/health").json() == {"status": "ok"}
        r = c.get("/ready")
        assert r.status_code == 503 and r.json() == {"status": "not_ready"}
        assert c.get("/api/me").status_code == 401
