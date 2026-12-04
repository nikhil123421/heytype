"""Unit tests for auth_service, players_repo and ledger_repo using an in-memory fake pool."""

from __future__ import annotations

import asyncio
import uuid
from contextlib import asynccontextmanager

import asyncpg
import pytest

from app.domain.ids import generate_token
from app.repositories import ledger_repo
from app.services import auth_service as a
from app.services.auth_service import (
    AuthService,
    InvalidToken,
    InvalidUsername,
    UsernameTaken,
    hash_token,
    validate_username,
    verify_token,
)

KEY = "test-key"


class FakeDB:
    def __init__(self) -> None:
        self.players: list[dict] = []
        self.ledger: list[dict] = []
        self.inventory: list[dict] = []
        self.transactions = 0
        self.committed = 0
        self.race_on_insert = False


class FakeConn:
    def __init__(self, db: FakeDB) -> None:
        self.db = db
        self._pending: tuple[list, list] | None = None

    def transaction(self, isolation: str = "read_committed"):
        db = self.db

        @asynccontextmanager
        async def cm():
            db.transactions += 1
            snap = ([dict(p) for p in db.players], [dict(x) for x in db.ledger])
            try:
                yield
            except BaseException:
                db.players[:], db.ledger[:] = snap
                raise
            db.committed += 1

        return cm()

    async def fetchrow(self, sql: str, *args):
        db = self.db
        if sql.startswith("INSERT INTO players"):
            username, token_hash, balance = args
            if db.race_on_insert or any(
                p["username"].lower() == username.lower() for p in db.players
            ):
                exc = asyncpg.UniqueViolationError("dup")
                exc.constraint_name = "players_username_lower_unique"
                raise exc
            row = {
                "player_id": uuid.uuid4(),
                "username": username,
                "token_hash": token_hash,
                "coin_balance": balance,
            }
            db.players.append(row)
            return row
        if "WHERE username_lower = lower($1)" in sql:
            return next((p for p in db.players if p["username"].lower() == args[0].lower()), None)
        if "WHERE token_hash = $1" in sql:
            return next((p for p in db.players if p["token_hash"] == args[0]), None)
        raise AssertionError(sql)

    async def fetch(self, sql: str, *args):
        assert "FROM inventory" in sql
        return [r for r in self.db.inventory if r["player_id"] == args[0]]

    async def execute(self, sql: str, *args):
        assert "INSERT INTO transaction_ledger" in sql
        player_id, ref, amount = args
        if any(l["reference_key"] == ref for l in self.db.ledger):
            raise asyncpg.UniqueViolationError("dup")
        self.db.ledger.append(
            {"player_id": player_id, "reference_key": ref, "granted_amount": amount}
        )


class FakePool:
    def __init__(self, db: FakeDB) -> None:
        self.db = db

    @asynccontextmanager
    async def acquire(self):
        yield FakeConn(self.db)


@pytest.fixture
def db() -> FakeDB:
    return FakeDB()


@pytest.fixture
def svc(db: FakeDB) -> AuthService:
    return AuthService(FakePool(db), KEY)


def run(coro):
    return asyncio.run(coro)


# --- username validation -------------------------------------------------

@pytest.mark.parametrize("name", ["abc", "a_b", "A1b2C3d4E5f6G7h8", "___", "123"])
def test_valid_usernames(name):
    validate_username(name)


@pytest.mark.parametrize(
    "name,fragment",
    [("ab", "at least"), ("", "at least"), ("a" * 17, "at most"),
     ("bad name", "only letters"), ("abc!", "only letters"), ("abc\n", "only letters"),
     ("héllo", "only letters")],
)
def test_invalid_usernames(name, fragment):
    with pytest.raises(InvalidUsername) as ei:
        validate_username(name)
    assert fragment in ei.value.rule


# --- tokens and hashing --------------------------------------------------

def test_token_entropy_and_uniqueness():
    tokens = {generate_token() for _ in range(50)}
    assert len(tokens) == 50
    # 32 bytes urlsafe-base64 -> 43 chars
    assert all(len(t) >= 43 for t in tokens)


def test_hash_is_hmac_sha256_and_key_dependent():
    h1 = hash_token("tok", "k1")
    assert len(h1) == 64 and h1 == hash_token("tok", "k1")
    assert h1 != hash_token("tok", "k2")
    assert h1 != hash_token("tok2", "k1")
    import hashlib
    assert h1 != hashlib.sha256(b"tok").hexdigest()


def test_empty_key_rejected():
    with pytest.raises(ValueError):
        hash_token("t", "")
    with pytest.raises(ValueError):
        AuthService(None, "")


def test_verify_token_uses_compare_digest(monkeypatch):
    calls = []
    real = a.hmac.compare_digest

    def spy(x, y):
        calls.append((x, y))
        return real(x, y)

    monkeypatch.setattr(a.hmac, "compare_digest", spy)
    stored = hash_token("tok", KEY)
    assert verify_token("tok", stored, KEY) is True
    assert verify_token("nope", stored, KEY) is False
    assert len(calls) == 2


# --- registration --------------------------------------------------------

def test_register_writes_player_and_ledger_in_one_transaction(svc, db):
    res = run(svc.register("Alice"))
    assert res.player_token
    assert res.profile.username == "Alice"
    assert res.profile.coin_balance == 300
    assert len(db.players) == 1 and len(db.ledger) == 1
    p = db.players[0]
    assert db.ledger[0]["reference_key"] == f"starting_balance:{p['player_id']}"
    assert db.ledger[0]["granted_amount"] == p["coin_balance"] == 300
    assert db.transactions == 1 and db.committed == 1


def test_raw_token_never_stored(svc, db):
    res = run(svc.register("Alice"))
    assert db.players[0]["token_hash"] == hash_token(res.player_token, KEY)
    blob = repr(db.players) + repr(db.ledger)
    assert res.player_token not in blob


def test_duplicate_username_case_insensitive_rejected(svc, db):
    run(svc.register("Alice"))
    with pytest.raises(UsernameTaken):
        run(svc.register("aLICE"))
    assert len(db.players) == 1


def test_duplicate_with_wrong_or_foreign_token_rejected(svc):
    run(svc.register("Alice"))
    bob = run(svc.register("Bobby"))
    with pytest.raises(UsernameTaken):
        run(svc.register("Alice", "garbage"))
    with pytest.raises(UsernameTaken):
        run(svc.register("Alice", bob.player_token))


def test_unique_violation_race_maps_to_taken_and_rolls_back(svc, db):
    db.race_on_insert = True
    with pytest.raises(UsernameTaken):
        run(svc.register("Alice"))
    assert db.players == [] and db.ledger == []


def test_other_unique_violation_propagates(svc, db):
    class Conn(FakeConn):
        async def fetchrow(self, sql, *args):
            if sql.startswith("INSERT INTO players"):
                exc = asyncpg.UniqueViolationError("dup")
                exc.constraint_name = "players_token_hash_unique"
                raise exc
            return await super().fetchrow(sql, *args)

    class Pool(FakePool):
        @asynccontextmanager
        async def acquire(self):
            yield Conn(self.db)

    with pytest.raises(asyncpg.UniqueViolationError):
        run(AuthService(Pool(db), KEY).register("Alice"))


def test_reregistration_with_valid_token_returns_profile_without_token(svc, db):
    first = run(svc.register("Alice"))
    db.inventory.append({"player_id": first.profile.player_id, "power": "FOG_OF_FEAR", "charges": 2})
    again = run(svc.register("alice", first.player_token))
    assert again.player_token is None
    assert again.profile.player_id == first.profile.player_id
    assert again.profile.inventory == {"FOG_OF_FEAR": 2}
    assert len(db.players) == 1


def test_invalid_username_rejected_before_db(svc, db):
    with pytest.raises(InvalidUsername):
        run(svc.register("x"))
    assert db.transactions == 0 and db.players == []


def test_starting_balance_from_config(db):
    from app.config import GameConfig

    cfg = GameConfig.from_mapping({"reward.starting_balance": 250})
    res = run(AuthService(FakePool(db), KEY, cfg).register("Alice"))
    assert res.profile.coin_balance == 250 and db.ledger[0]["granted_amount"] == 250


# --- lookup --------------------------------------------------------------

def test_authenticate_restores_profile(svc, db):
    res = run(svc.register("Alice"))
    db.inventory.append({"player_id": res.profile.player_id, "power": "FLIP_CURSE", "charges": 3})
    prof = run(svc.authenticate(res.player_token))
    assert prof.player_id == res.profile.player_id
    assert prof.coin_balance == 300
    assert prof.inventory == {"FLIP_CURSE": 3}


@pytest.mark.parametrize("bad", ["", "unknown-token", None])
def test_authenticate_unknown_token_rejected(svc, bad):
    run(svc.register("Alice"))
    with pytest.raises(InvalidToken):
        run(svc.authenticate(bad))


def test_username_is_not_a_credential(svc):
    run(svc.register("Alice"))
    with pytest.raises(InvalidToken):
        run(svc.authenticate("Alice"))


def test_starting_balance_key_format():
    pid = uuid.uuid4()
    assert ledger_repo.starting_balance_key(pid) == f"starting_balance:{pid}"
