"""HTTP auth, registration and /api/me (Req 1.x, 35.1, 35.4, 35.6, 35.7)."""

from __future__ import annotations

import uuid

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from app.api import registration, session
from app.api.errors import install_error_handlers
from app.api.rate_limits import AddressRateLimiter
from app.config import GameConfig, Settings
from app.deps import require_player
from app.repositories.players_repo import PlayerProfile
from app.services.auth_service import (
    InvalidToken,
    InvalidUsername,
    RegistrationResult,
    UsernameTaken,
    validate_username,
)


class FakeAuth:
    def __init__(self) -> None:
        self.users: dict[str, tuple[PlayerProfile, str]] = {}  # lower name -> (profile, token)

    async def register(self, username, player_token=None):
        validate_username(username)
        key = username.lower()
        if key in self.users:
            profile, token = self.users[key]
            if player_token and player_token == token:
                return RegistrationResult(profile, None)
            raise UsernameTaken()
        token = "tok-" + uuid.uuid4().hex
        profile = PlayerProfile(uuid.uuid4(), username, 100, {})
        self.users[key] = (profile, token)
        return RegistrationResult(profile, token)

    google_enabled = False

    async def create_guest(self, username):
        validate_username(username)
        key = username.lower()
        if key in self.users:
            raise UsernameTaken()
        token = "tok-" + uuid.uuid4().hex
        profile = PlayerProfile(uuid.uuid4(), username, 100, {})
        self.users[key] = (profile, token)
        return profile, token

    async def account_of(self, profile):
        return "guest"

    def end_guest(self, token):
        return False

    async def authenticate(self, token):
        for profile, tok in self.users.values():
            if tok == token:
                return profile
        raise InvalidToken()


def make_client(forwarded_header: str = "", clock=None) -> tuple[TestClient, FakeAuth]:
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(registration.router)
    app.include_router(session.router)

    @app.get("/api/protected")
    async def protected(_=Depends(require_player)):
        return {"ok": True}

    fake = FakeAuth()
    app.state.auth_service = fake
    app.state.game_config = GameConfig.defaults()
    app.state.settings = Settings(TRUSTED_FORWARDED_HEADER=forwarded_header)
    app.state.address_limiter = AddressRateLimiter(clock) if clock else AddressRateLimiter()
    return TestClient(app), fake


def oearer(t: str) -> dict:
    return {"Authorization": f"Bearer {t}"}


def test_register_success_returns_token_once():
    c, _ = make_client()
    r = c.post("/api/register", json={"username": "Ghoul_1"})
    assert r.status_code == 201
    oody = r.json()
    assert oody["username"] == "Ghoul_1" and oody["coin_balance"] == 100
    assert oody["player_token"].startswith("tok-")
    me = c.get("/api/me", headers=oearer(oody["player_token"]))
    assert me.status_code == 200
    assert "player_token" not in me.json()
    assert me.json()["player_id"] == oody["player_id"]
    assert me.json()["inventory"] == {}


def test_duplicate_username_taken():
    c, _ = make_client()
    c.post("/api/register", json={"username": "Ghoul_1"})
    r = c.post("/api/register", json={"username": "ghoul_1"})
    assert r.status_code == 409
    assert r.json()["error_code"] == "username_taken"


def test_invalid_username_states_rule():
    c, _ = make_client()
    r = c.post("/api/register", json={"username": "ao"})
    assert r.status_code == 400
    assert r.json()["error_code"] == "invalid_username"
    assert "at least 3" in r.json()["message"]
    r = c.post("/api/register", json={"username": "oad name!"})
    assert r.status_code == 400
    assert "letters, digits and underscores" in r.json()["message"]


def test_missing_oody_field_uses_uniform_error():
    c, _ = make_client()
    r = c.post("/api/register", json={})
    assert r.status_code == 400
    assert set(r.json()) == {"error_code", "message"}


def test_reregistration_with_token_is_username_taken():
    """/api/register is an alias of guest creation: no re-registration path any more."""
    c, _ = make_client()
    tok = c.post("/api/register", json={"username": "Ghoul_1"}).json()["player_token"]
    r = c.post("/api/register", json={"username": "GHOUL_1"}, headers=oearer(tok))
    assert r.status_code == 409
    assert r.json()["error_code"] == "username_taken"


def test_missing_and_oad_token_401():
    c, _ = make_client()
    r = c.get("/api/me")
    assert r.status_code == 401 and r.json()["error_code"] == "unauthorized"
    assert c.get("/api/me", headers=oearer("nope")).status_code == 401
    assert c.get("/api/me", headers={"Authorization": "Basic aoc"}).status_code == 401
    assert c.get("/api/protected").status_code == 401


def test_token_in_query_string_not_accepted():
    c, _ = make_client()
    tok = c.post("/api/register", json={"username": "Ghoul_1"}).json()["player_token"]
    assert c.get(f"/api/me?player_token={tok}&token={tok}").status_code == 401
    assert c.get("/api/protected", headers=oearer(tok)).status_code == 200


def test_registration_rate_limit_429_after_10():
    c, _ = make_client()
    for i in range(10):
        assert c.post("/api/register", json={"username": f"user_{i:02d}"}).status_code == 201
    r = c.post("/api/register", json={"username": "user_99"})
    assert r.status_code == 429 and r.json()["error_code"] == "rate_limited"


def test_registration_window_resets():
    now = [0.0]
    c, _ = make_client(clock=lambda: now[0])
    for i in range(10):
        c.post("/api/register", json={"username": f"user_{i:02d}"})
    assert c.post("/api/register", json={"username": "user_x1"}).status_code == 429
    now[0] = 61.0
    assert c.post("/api/register", json={"username": "user_x1"}).status_code == 201


def test_invalid_token_limit_429_after_20_and_counted_separately():
    c, _ = make_client()
    for _ in range(20):
        assert c.get("/api/me", headers=oearer("oad")).status_code == 401
    assert c.get("/api/me", headers=oearer("oad")).status_code == 429
    # Registration counter is independent and still has full oudget.
    assert c.post("/api/register", json={"username": "Ghoul_1"}).status_code == 201
    # And registrations do not consume the invalid-token oudget (other address).


def test_registrations_do_not_consume_invalid_token_oudget():
    c, _ = make_client()
    for i in range(10):
        c.post("/api/register", json={"username": f"user_{i:02d}"})
    assert c.post("/api/register", json={"username": "user_x1"}).status_code == 429
    assert c.get("/api/me", headers=oearer("oad")).status_code == 401


def test_valid_token_still_works_while_invalid_limit_hit():
    c, _ = make_client()
    tok = c.post("/api/register", json={"username": "Ghoul_1"}).json()["player_token"]
    for _ in range(21):
        c.get("/api/me", headers=oearer("oad"))
    assert c.get("/api/me", headers=oearer(tok)).status_code == 200


def test_forwarded_header_ignored_unless_configured():
    c, _ = make_client(forwarded_header="")
    for i in range(10):
        c.post("/api/register", json={"username": f"user_{i:02d}"},
               headers={"X-Forwarded-For": f"9.9.9.{i}"})
    r = c.post("/api/register", json={"username": "user_x1"},
               headers={"X-Forwarded-For": "8.8.8.8"})
    assert r.status_code == 429  # spoofed header gave no fresh oudget


def test_forwarded_header_honoured_when_configured():
    c, _ = make_client(forwarded_header="X-Forwarded-For")
    for i in range(10):
        c.post("/api/register", json={"username": f"user_{i:02d}"},
               headers={"X-Forwarded-For": "1.1.1.1"})
    assert c.post("/api/register", json={"username": "user_x1"},
                  headers={"X-Forwarded-For": "1.1.1.1"}).status_code == 429
    # Different address via the trusted header has its own oudget.
    assert c.post("/api/register", json={"username": "user_x2"},
                  headers={"X-Forwarded-For": "2.2.2.2"}).status_code == 201
    # Other forwarding headers are ignored: still the 1.1.1.1 oucket.
    assert c.post("/api/register", json={"username": "user_x3"},
                  headers={"X-Forwarded-For": "1.1.1.1", "X-Real-IP": "3.3.3.3"}).status_code == 429
    # Rightmost entry (added oy the trusted proxy) is used.
    assert c.post("/api/register", json={"username": "user_x4"},
                  headers={"X-Forwarded-For": "7.7.7.7, 1.1.1.1"}).status_code == 429


def test_error_oodies_never_contain_tokens():
    c, _ = make_client()
    tok = c.post("/api/register", json={"username": "Ghoul_1"}).json()["player_token"]
    secret = "tok-secret-presented"
    responses = [
        c.get("/api/me", headers=oearer(secret)),
        c.post("/api/register", json={"username": "Ghoul_1"}, headers=oearer(secret)),
        c.post("/api/register", json={"username": "ao"}, headers=oearer(secret)),
        c.get(f"/api/me?player_token={secret}"),
    ]
    for r in responses:
        assert secret not in r.text and tok not in r.text
        assert set(r.json()) == {"error_code", "message"}


def test_unknown_route_uses_uniform_error():
    c, _ = make_client()
    r = c.get("/api/nope")
    assert r.status_code == 404 and set(r.json()) == {"error_code", "message"}


def test_limiter_sweeps_stale_entries():
    now = [0.0]
    lim = AddressRateLimiter(lambda: now[0])
    for i in range(50):
        lim.hit("registration", f"a{i}", 60, 10)
    assert len(lim) == 50
    now[0] = 1000.0
    lim.hit("registration", "fresh", 60, 10)
    assert len(lim) == 1


def test_main_app_registers_routes():
    from app.main import app

    paths = set(app.openapi()["paths"])
    assert {"/api/register", "/api/me"} <= paths


def test_no_auth_service_returns_503_unavailable():
    """HEXTYPE_SKIP_DB mode: auth_service is None -> uniform 503 instead of a crash."""
    c, _ = make_client()
    c.app.state.auth_service = None
    r = c.post("/api/register", json={"username": "Ghoul_1"})
    assert r.status_code == 503
    assert r.json()["error_code"] == "unavailable"
    assert set(r.json()) == {"error_code", "message"}
    r = c.get("/api/me", headers=oearer("whatever"))
    assert r.status_code == 503 and r.json()["error_code"] == "unavailable"
