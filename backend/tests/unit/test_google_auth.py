"""POST /api/auth/google with a locally generated ES256 JWKS (no network, in-memory player table)."""

from __future__ import annotations

import json
import time
import uuid
from contextlib import asynccontextmanager

import asyncpg
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import registration, session
from app.api.errors import install_error_handlers
from app.api.rate_limits import AddressRateLimiter
from app.config import GameConfig, Settings
from app.repositories import players_repo
from app.services.auth_service import AuthService, hash_token
from app.services.supabase_auth import SupabaseVerifier

SUPABASE_URL = "https://proj.supabase.test"
ISSUER = f"{SUPABASE_URL}/auth/v1"
KID = "kid-1"
KEY = ec.generate_private_key(ec.SECP256R1())
OTHER_KEY = ec.generate_private_key(ec.SECP256R1())
JWKS = {"keys": [{**json.loads(jwt.algorithms.ECAlgorithm.to_jwk(KEY.public_key())),
                  "kid": KID, "alg": "ES256", "use": "sig"}]}
KEY_B = "k" * 32


def make_token(sub, *, key=KEY, aud="authenticated", iss=ISSUER, exp_in=600, kid=KID):
    claims = {"sub": str(sub), "aud": aud, "iss": iss, "exp": int(time.time()) + exp_in}
    return jwt.encode(claims, key, algorithm="ES256", headers={"kid": kid})


class FakeDb:
    def __init__(self) -> None:
        self.players: list[dict] = []
        self.ledger: list[tuple] = []

    def add(self, username, *, auth_user_id=None, balance=300, token_hash="old"):
        row = {"player_id": uuid.uuid4(), "username": username, "token_hash": token_hash,
               "coin_balance": balance, "auth_user_id": auth_user_id}
        self.players.append(row)
        return row


class FakeConn:
    def __init__(self, db: FakeDb) -> None:
        self.db = db

    @asynccontextmanager
    async def transaction(self, **kw):
        yield

    def _find(self, pred):
        return next((p for p in self.db.players if pred(p)), None)

    async def fetchrow(self, sql, *a):
        if "WHERE auth_user_id = $1" in sql:
            return self._find(lambda p: p["auth_user_id"] == a[0])
        if "WHERE username_lower = lower($1)" in sql:
            return self._find(lambda p: p["username"].lower() == a[0].lower())
        if "WHERE token_hash = $1" in sql:
            return self._find(lambda p: p["token_hash"] == a[0])
        if sql.startswith("INSERT INTO players"):
            if self._find(lambda p: p["username"].lower() == a[0].lower()):
                err = asyncpg.UniqueViolationError()
                err.constraint_name = players_repo.USERNAME_LOWER_CONSTRAINT
                raise err
            return self.db.add(a[0], auth_user_id=a[3], balance=a[2], token_hash=a[1])
        raise AssertionError(sql)

    async def fetch(self, sql, *a):
        assert sql.startswith("SELECT power, charges FROM inventory")
        return []

    async def fetchval(self, sql, *a):
        assert sql.startswith("SELECT auth_user_id FROM players")
        row = self._find(lambda p: p["player_id"] == a[0])
        return row["auth_user_id"] if row else None

    async def execute(self, sql, *a):
        if sql.startswith("UPDATE players SET token_hash"):
            self._find(lambda p: p["player_id"] == a[0])["token_hash"] = a[1]
        elif sql.startswith("INSERT INTO transaction_ledger"):
            self.db.ledger.append(a)
        else:
            raise AssertionError(sql)


class FakePool:
    def __init__(self, db: FakeDb) -> None:
        self.db = db

    @asynccontextmanager
    async def acquire(self):
        yield FakeConn(self.db)


def make_client(monkeypatch, *, google=True):
    db = FakeDb()
    verifier = SupabaseVerifier(SUPABASE_URL) if google else None
    if verifier is not None:
        monkeypatch.setattr(verifier._jwks, "fetch_data", lambda: JWKS)
    cfg = GameConfig.defaults()
    auth = AuthService(FakePool(db), KEY_B, cfg, verifier=verifier)
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(registration.router)
    app.include_router(session.router)
    app.state.auth_service = auth
    app.state.game_config = cfg
    app.state.settings = Settings()
    app.state.address_limiter = AddressRateLimiter()
    return TestClient(app), db, auth


def post(c, token, username=None):
    body = {"access_token": token}
    if username is not None:
        body["username"] = username
    return c.post("/api/auth/google", json=body)


def test_existing_player_signs_in_and_rotates_token(monkeypatch):
    c, db, _ = make_client(monkeypatch)
    sub = uuid.uuid4()
    row = db.add("Ghoul_1", auth_user_id=sub, token_hash="stale")
    r = post(c, make_token(sub))
    assert r.status_code == 200
    body = r.json()
    assert body["username"] == "Ghoul_1" and body["account"] == "google"
    assert body["player_id"] == str(row["player_id"]) and body["coin_balance"] == 300
    assert row["token_hash"] == hash_token(body["player_token"], KEY_B) != "stale"
    me = c.get("/api/me", headers={"Authorization": f"Bearer {body['player_token']}"})
    assert me.status_code == 200 and me.json()["account"] == "google"
    assert len(db.players) == 1


def test_unknown_user_without_username_needs_username(monkeypatch):
    c, db, _ = make_client(monkeypatch)
    r = post(c, make_token(uuid.uuid4()))
    assert r.status_code == 200 and r.json() == {"needs_username": True}
    assert db.players == []


def test_unknown_user_with_username_creates_player_with_starting_balance(monkeypatch):
    c, db, _ = make_client(monkeypatch)
    sub = uuid.uuid4()
    r = post(c, make_token(sub), "Newbie_1")
    assert r.status_code == 200
    body = r.json()
    assert body["username"] == "Newbie_1" and body["coin_balance"] == 300 and body["account"] == "google"
    assert len(db.players) == 1 and db.players[0]["auth_user_id"] == sub
    assert db.players[0]["token_hash"] == hash_token(body["player_token"], KEY_B)
    assert len(db.ledger) == 1 and db.ledger[0][2] == 300  # starting-balance credit
    # signing in again with the same Google account returns the same player
    again = post(c, make_token(sub))
    assert again.status_code == 200 and again.json()["player_id"] == body["player_id"]
    assert len(db.players) == 1


def test_username_taken_by_player_or_guest(monkeypatch):
    c, db, auth = make_client(monkeypatch)
    db.add("Taken_1", auth_user_id=uuid.uuid4())
    r = post(c, make_token(uuid.uuid4()), "taken_1")
    assert r.status_code == 409 and r.json()["error_code"] == "username_taken"
    auth.guests.create("GuestName", "h", 300)
    r = post(c, make_token(uuid.uuid4()), "guestname")
    assert r.status_code == 409 and r.json()["error_code"] == "username_taken"
    assert len(db.players) == 1


def test_invalid_username_rejected(monkeypatch):
    c, db, _ = make_client(monkeypatch)
    r = post(c, make_token(uuid.uuid4()), "a!")
    assert r.status_code == 400 and r.json()["error_code"] == "invalid_username"
    assert db.players == []


@pytest.mark.parametrize(
    "token",
    [
        "not-a-jwt",
        "",
        make_token(uuid.uuid4(), key=OTHER_KEY),  # signed by another key
        make_token(uuid.uuid4(), exp_in=-60),  # expired
        make_token(uuid.uuid4(), aud="anon"),  # wrong audience
        make_token(uuid.uuid4(), iss="https://evil.test/auth/v1"),  # wrong issuer
        make_token(uuid.uuid4(), kid="unknown-kid"),
        jwt.encode({"sub": str(uuid.uuid4()), "aud": "authenticated", "iss": ISSUER,
                    "exp": int(time.time()) + 600}, "x" * 32, algorithm="HS256"),  # no HS secret configured
    ],
)
def test_invalid_token_is_rejected_uniformly(monkeypatch, token):
    c, db, _ = make_client(monkeypatch)
    r = post(c, token, "Newbie_1")
    assert r.status_code == 401
    assert r.json()["error_code"] == "invalid_google_token"
    assert set(r.json()) == {"error_code", "message"}
    assert token not in r.text or token == ""
    assert db.players == []


def test_google_disabled_returns_503(monkeypatch):
    c, _, _ = make_client(monkeypatch, google=False)
    r = post(c, "anything")
    assert r.status_code == 503 and r.json()["error_code"] == "unavailable"


def test_minor_clock_skew_accepted(monkeypatch):
    c, _, _ = make_client(monkeypatch)
    now = int(time.time())
    token = jwt.encode(
        {"sub": str(uuid.uuid4()), "aud": "authenticated", "iss": ISSUER, "iat": now + 5, "nbf": now + 5, "exp": now + 600},
        KEY,
        algorithm="ES256",
        headers={"kid": KID},
    )
    r = post(c, token)
    assert r.status_code == 200 and r.json() == {"needs_username": True}
