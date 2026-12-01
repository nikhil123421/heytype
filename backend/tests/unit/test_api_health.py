"""Operational endpoints (Req 38)."""

from __future__ import annotations

from contextlib import asynccontextmanager

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import health
from app.api.errors import install_error_handlers
from app.api.rate_limits import AddressRateLimiter
from app.config import GameConfig


class _Conn:
    def __init__(self, ok: bool) -> None:
        self.ok = ok

    async def fetchval(self, *_a):
        if not self.ok:
            raise RuntimeError("db down postgresql://u:secret@h/db")
        return 1


class _Pool:
    def __init__(self, ok: bool = True) -> None:
        self.ok = ok

    @asynccontextmanager
    async def acquire(self):
        yield _Conn(self.ok)


def make_client(pool=None, ready=True) -> TestClient:
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(health.router)
    app.state.game_config = GameConfig.defaults()
    app.state.address_limiter = AddressRateLimiter()
    app.state.db_pool = pool
    app.state.ready = ready
    return TestClient(app)


def test_health_ok_without_token() -> None:
    r = make_client().get("/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}


def test_ready_ok() -> None:
    r = make_client(_Pool(True)).get("/ready")
    assert r.status_code == 200 and r.json() == {"status": "ready"}


def test_ready_503_when_db_check_fails() -> None:
    r = make_client(_Pool(False)).get("/ready")
    assert r.status_code == 503 and r.json() == {"status": "not_ready"}
    assert "secret" not in r.text


def test_ready_503_without_pool_or_when_not_ready() -> None:
    assert make_client(None, ready=False).get("/ready").json() == {"status": "not_ready"}
    assert make_client(_Pool(True), ready=False).get("/ready").status_code == 503


def test_head_allowed() -> None:
    c = make_client(_Pool(True))
    assert c.head("/health").status_code == 200
    assert c.head("/ready").status_code == 200


@pytest.mark.parametrize("method", ["post", "put", "delete", "patch"])
def test_other_methods_405(method: str) -> None:
    c = make_client(_Pool(True))
    assert getattr(c, method)("/health").status_code == 405
    assert getattr(c, method)("/ready").status_code == 405


def test_rate_limit_429_on_61st_request() -> None:
    c = make_client()
    for _ in range(60):
        assert c.get("/health").status_code == 200
    r = c.get("/health")
    assert r.status_code == 429
    assert set(r.json()) == {"error_code", "message"}
