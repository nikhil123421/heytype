"""GET /api/stats and /api/matches (Req 30.1, 30.2, 30.5, 30.7)."""

from __future__ import annotations

import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import stats
from app.api.errors import install_error_handlers
from app.api.rate_limits import AddressRateLimiter
from app.config import GameConfig
from app.repositories import stats_repo
from app.repositories.players_repo import PlayerProfile
from app.services.auth_service import InvalidToken

TOKEN = "tok-secret-value"
PLAYER = PlayerProfile(uuid.uuid4(), "Ghoul_1", 100, {})


class FakeAuth:
    async def authenticate(self, token):
        if token == TOKEN:
            return PLAYER
        raise InvalidToken()


class FakePool:
    @asynccontextmanager
    async def acquire(self):
        yield object()


def make_client(monkeypatch, lifetime=None, history=None):
    calls = {}

    async def fake_stats(conn, player_id):
        calls["stats"] = player_id
        return lifetime or stats_repo.LifetimeStats(0, 0, 0.0, 0.0, 0.0, 0.0, 0)

    async def fake_recent(conn, player_id, limit=20):
        calls["limit"] = limit
        return (history or [])[:limit]

    monkeypatch.setattr(stats_repo, "get_lifetime_stats", fake_stats)
    monkeypatch.setattr(stats_repo, "list_recent_matches", fake_recent)
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(stats.router)
    app.state.auth_service = FakeAuth()
    app.state.game_config = GameConfig.defaults()
    app.state.address_limiter = AddressRateLimiter()
    app.state.db_pool = FakePool()
    return TestClient(app), calls


H = {"Authorization": f"Bearer {TOKEN}"}


def entry(i: int, **kw):
    base = dict(
        match_id=uuid.uuid4(),
        date=datetime(2024, 1, 1, 12, i, tzinfo=timezone.utc),
        placement=1,
        wpm=55.5,
        accuracy=97.0,
        player_count=3,
        coins_granted=10,
        result="FINISHED",
    )
    base.update(kw)
    return stats_repo.MatchHistoryEntry(**base)


def test_stats_fields(monkeypatch):
    s = stats_repo.LifetimeStats(3, 1, 33.3, 80.5, 60.2, 96.4, 45)
    c, calls = make_client(monkeypatch, lifetime=s)
    r = c.get("/api/stats", headers=H)
    assert r.status_code == 200
    assert r.json() == {
        "matches_played": 3,
        "wins": 1,
        "win_rate": 33.3,
        "best_wpm": 80.5,
        "average_wpm": 60.2,
        "average_accuracy": 96.4,
        "total_coins_earned": 45,
        "ai_matches_played": 0,
        "ai_wins": 0,
        "guest": False,
    }
    assert calls["stats"] == PLAYER.player_id
    assert TOKEN not in r.text


def test_stats_empty_state(monkeypatch):
    c, _ = make_client(monkeypatch)
    body = c.get("/api/stats", headers=H).json()
    assert body.pop("guest") is False
    assert all(v == 0 for v in body.values())
    assert c.get("/api/matches", headers=H).json() == {"matches": [], "guest": False}


def test_matches_default_limit_20_and_shape(monkeypatch):
    hist = [entry(i % 60) for i in range(25)]
    c, calls = make_client(monkeypatch, history=hist)
    r = c.get("/api/matches", headers=H)
    assert r.status_code == 200
    assert calls["limit"] == 20 and len(r.json()["matches"]) == 20
    m = r.json()["matches"][0]
    assert set(m) == {
        "match_id", "date", "placement", "wpm", "accuracy",
        "player_count", "coins_granted", "result", "mode", "ai_difficulty",
    }
    assert m["date"].startswith("2024-01-01T12:00")
    assert TOKEN not in r.text


def test_matches_no_finisher_zero_coins_and_dnf_null_wpm(monkeypatch):
    hist = [entry(0, result="DNF", wpm=None, accuracy=None, coins_granted=0, placement=2)]
    c, _ = make_client(monkeypatch, history=hist)
    m = c.get("/api/matches", headers=H).json()["matches"][0]
    assert m["coins_granted"] == 0 and m["wpm"] is None and m["result"] == "DNF"


def test_matches_limit_validation(monkeypatch):
    c, calls = make_client(monkeypatch, history=[entry(i) for i in range(5)])
    assert len(c.get("/api/matches?limit=3", headers=H).json()["matches"]) == 3
    for bad in ("0", "21", "-1", "abc"):
        r = c.get(f"/api/matches?limit={bad}", headers=H)
        assert r.status_code == 400, bad
        assert set(r.json()) == {"error_code", "message"}


def test_auth_required(monkeypatch):
    c, calls = make_client(monkeypatch)
    for path in ("/api/stats", "/api/matches"):
        assert c.get(path).status_code == 401
        r = c.get(path, headers={"Authorization": "Bearer nope"})
        assert r.status_code == 401 and r.json()["error_code"] == "unauthorized"
    assert "stats" not in calls


def test_guest_stats_and_matches_are_empty_without_db(monkeypatch):
    from app.services.guest_store import GuestStore

    c, calls = make_client(monkeypatch)
    store = GuestStore()
    g = store.create("Guesty", "h", 300)

    class GuestAuth:
        async def authenticate(self, token):
            return g

    c.app.state.auth_service = GuestAuth()
    c.app.state.db_pool = None  # any DB access would raise
    s = c.get("/api/stats", headers=H).json()
    assert s["guest"] is True and s["matches_played"] == 0
    assert c.get("/api/matches", headers=H).json() == {"matches": [], "guest": True}
    assert calls == {}
