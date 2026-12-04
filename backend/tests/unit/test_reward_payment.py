"""Unit tests for match persistence and the reward payment transaction (fake DB, no Postgres)."""

from __future__ import annotations

import asyncio
import copy
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import asyncpg
import pytest

from dataclasses import replace

from app.config import GameConfig
from app.repositories import matches_repo, rewards_repo
from app.repositories.matches_repo import MatchPlayerRow

TABLE = GameConfig.defaults().reward_table
NOW = datetime(2025, 1, 1, 12, 0, tzinfo=timezone.utc)


class FakeDB:
    def __init__(self) -> None:
        self.players: dict[UUID, int] = {}
        self.player_locks: dict[UUID, asyncio.Lock] = {}
        self.matches: dict[UUID, dict] = {}
        self.match_locks: dict[UUID, asyncio.Lock] = {}
        self.match_players: dict[tuple, dict] = {}
        self.ledger: dict[str, dict] = {}
        self.fail_queue: list[Exception] = []
        self.attempts = 0
        self.lock_orders: list[list[UUID]] = []
        self.seq = 0

    def add_player(self, balance: int = 0) -> UUID:
        pid = uuid4()
        self.players[pid] = balance
        self.player_locks[pid] = asyncio.Lock()
        return pid

    def add_ledger(self, pid, key, entry_type, granted, created_at=NOW) -> None:
        self.seq += 1
        self.ledger[key] = {
            "entry_id": self.seq, "player_id": pid, "entry_type": entry_type,
            "requested": granted, "granted": granted, "capped": False, "created_at": created_at,
        }

    def snap(self):
        return copy.deepcopy((self.players, self.matches, self.match_players, self.ledger))

    def restore(self, s) -> None:
        self.players, self.matches, self.match_players, self.ledger = s

    def reward_rows(self, pid=None):
        return [r for r in self.ledger.values() if r["entry_type"] == "reward"
                and (pid is None or r["player_id"] == pid)]


class FakeConn:
    def __init__(self, db: FakeDB) -> None:
        self.db = db
        self.held: list[asyncio.Lock] = []
        self.first = True

    @asynccontextmanager
    async def transaction(self, **kwargs):
        self.snapshot = self.db.snap()
        self.db.attempts += 1
        try:
            yield
        except BaseException:
            self.db.restore(self.snapshot)
            raise
        finally:
            for lock in self.held:
                lock.release()
            self.held.clear()

    def _maybe_fail(self) -> None:
        if self.first:
            self.first = False
            if self.db.fail_queue:
                raise self.db.fail_queue.pop(0)

    async def fetchrow(self, sql, *a):
        self._maybe_fail()
        await asyncio.sleep(0)
        if sql.startswith("SELECT payment_status FROM matches") and "FOR UPDATE" in sql:
            m = self.db.matches.get(a[0])
            if m is None:
                return None
            lock = self.db.match_locks[a[0]]
            await lock.acquire()
            self.held.append(lock)
            self.snapshot = self.db.snap()
            return {"payment_status": self.db.matches[a[0]]["payment_status"]}
        if sql.startswith("SELECT mode, ai_difficulty FROM matches"):
            return {"mode": "MULTIPLAYER", "ai_difficulty": None}
        if sql.startswith("SELECT requested_amount, granted_amount, capped FROM transaction_ledger"):
            r = self.db.ledger.get(a[0])
            if r is None:
                return None
            return {"requested_amount": r["requested"], "granted_amount": r["granted"],
                    "capped": r["capped"]}
        raise AssertionError(sql)

    async def fetchval(self, sql, *a):
        self._maybe_fail()
        await asyncio.sleep(0)
        if sql.startswith("SELECT now()"):
            return NOW
        if sql.startswith("SELECT COALESCE(SUM(granted_amount)") or sql.startswith(
            "SELECT COALESCE(SUM(l.granted_amount)"
        ):
            pid, as_of, mins = a[:3]  # all fake matches are MULTIPLAYER
            cutoff = as_of - timedelta(minutes=mins)
            return sum(r["granted"] for r in self.db.reward_rows(pid) if r["created_at"] > cutoff)
        if sql.startswith("INSERT INTO transaction_ledger"):
            pid, key, req, granted, capped, created = a
            if key in self.db.ledger:
                return None
            self.db.seq += 1
            self.db.ledger[key] = {
                "entry_id": self.db.seq, "player_id": pid, "entry_type": "reward",
                "requested": req, "granted": granted, "capped": capped, "created_at": created,
            }
            return self.db.seq
        if sql.startswith("UPDATE players SET coin_balance = coin_balance + "):
            self.db.players[a[0]] += a[1]
            return self.db.players[a[0]]
        if sql.startswith("INSERT INTO matches"):
            if a[0] in self.db.matches:
                return None
            self.db.matches[a[0]] = {"payment_status": "UNPAID", "payment_attempts": 0,
                                     "winner_id": a[3], "closed_at": a[5],
                                     "duration_seconds": a[6], "passage_ids": a[7],
                                     "passage_id": a[2]}
            self.db.match_locks[a[0]] = asyncio.Lock()
            return a[0]
        raise AssertionError(sql)

    async def fetch(self, sql, *a):
        self._maybe_fail()
        await asyncio.sleep(0)
        if sql.startswith("SELECT player_id, coin_balance FROM players") and "FOR UPDATE" in sql:
            order = list(a[0])
            self.db.lock_orders.append(order)
            out = []
            for pid in order:
                lock = self.db.player_locks[pid]
                await lock.acquire()
                self.held.append(lock)
                out.append({"player_id": pid, "coin_balance": self.db.players[pid]})
            return out
        if sql.startswith("SELECT player_id, coin_balance FROM players"):
            return [{"player_id": p, "coin_balance": self.db.players[p]} for p in a[0]]
        if sql.startswith("SELECT player_id, rank, result"):
            rows = [r for (m, _), r in self.db.match_players.items() if m == a[0]]
            return sorted(rows, key=lambda r: r["rank"])
        if sql.startswith("SELECT player_id, reference_key, requested_amount"):
            prefix = a[0].rstrip("%")
            return [
                {"player_id": r["player_id"], "reference_key": k, "requested_amount": r["requested"],
                 "granted_amount": r["granted"], "capped": r["capped"]}
                for k, r in self.db.ledger.items()
                if r["entry_type"] == "reward" and k.startswith(prefix)
            ]
        raise AssertionError(sql)

    async def execute(self, sql, *a):
        self._maybe_fail()
        if sql.startswith("INSERT INTO match_players"):
            (mid, pid, rank, result, wpm, acc, peak, el, coins, win, ent, cc) = a
            self.db.match_players[(mid, pid)] = {
                "player_id": pid, "rank": rank, "result": result, "wpm": wpm, "accuracy": acc,
                "peak_progress": peak, "elapsed_typing_seconds": el, "coins_granted": coins,
                "is_winner": win, "entitled_rewards": list(ent), "correct_chars": cc,
            }
        elif sql.startswith("UPDATE match_players SET coins_granted"):
            self.db.match_players[(a[0], a[1])]["coins_granted"] = a[2]
        elif sql.startswith("UPDATE matches SET payment_status = 'PAID'"):
            m = self.db.matches[a[0]]
            m["payment_status"] = "PAID"
            m["payment_attempts"] += 1
        elif sql.startswith("UPDATE matches SET payment_attempts"):
            m = self.db.matches[a[0]]
            if m["payment_status"] == "UNPAID":
                m["payment_attempts"] += 1
        else:
            raise AssertionError(sql)


class FakePool:
    def __init__(self, db: FakeDB) -> None:
        self.db = db

    @asynccontextmanager
    async def acquire(self):
        yield FakeConn(self.db)


@pytest.fixture
def db() -> FakeDB:
    return FakeDB()


def mp(pid, rank, result, acc=100.0, peak=100.0, winner=False) -> MatchPlayerRow:
    return MatchPlayerRow(
        pid, rank, result, 50.0 if result == "FINISHED" else None, acc, peak, 30.0,
        is_winner=winner,
    )


def with_entitlements(rows, winner) -> list[MatchPlayerRow]:
    """Persisted entitlements for the payment tests, derived from the row values.

    The payment layer only reads ``entitlements``; it does not decide them. These
    arbitrary-but-plausible entitlements exercise ordering, caps and idempotency.
    The real closure rules (Req 43.12) are tested in ``test_economy_timed.py``.
    """
    any_finished = any(r.result == "FINISHED" for r in rows)
    out = []
    for r in rows:
        types: list[str] = []
        if any_finished:
            if winner is not None:
                if r.peak_progress >= 25.0:
                    types.append("participation")
                if r.player_id == winner:
                    types.append("win")
                if r.result == "FINISHED" and (r.accuracy or 0.0) >= 95.0:
                    types.append("accuracy_bonus")
            elif r.result == "FINISHED":
                types.append("participation")
        out.append(replace(r, entitlements=tuple(types)))
    return out


async def persist(db, rows, winner=None, match_id=None) -> UUID:
    mid = match_id or uuid4()
    rows = with_entitlements(rows, winner)
    await matches_repo.persist_closed_match(
        FakePool(db), mid, "ABCDEF", "p1", winner, NOW, NOW, rows, backoff=0
    )
    return mid


async def pay(db, mid, **kw):
    return await rewards_repo.pay_match_rewards(
        FakePool(db), mid, reward_table=TABLE, backoff=0, **kw
    )


async def two_player_win(db, a_balance=0):
    a, b = db.add_player(a_balance), db.add_player(0)
    mid = await persist(
        db, [mp(a, 1, "FINISHED", winner=True), mp(b, 2, "DNF", None, 50.0)], winner=a
    )
    db.attempts = 0  # count only payment attempts in tests
    return mid, a, b


async def test_persist_unpaid_and_idempotent(db):
    a, b = db.add_player(), db.add_player()
    rows = [mp(a, 1, "FINISHED", winner=True), mp(b, 2, "DNF", None, 10.0)]
    mid = uuid4()
    pool = FakePool(db)
    args = (mid, "ABCDEF", "p1", a, NOW, NOW, with_entitlements(rows, a))
    assert await matches_repo.persist_closed_match(pool, *args, backoff=0) is True
    assert await matches_repo.persist_closed_match(pool, *args, backoff=0) is False
    assert db.matches[mid]["payment_status"] == "UNPAID"
    assert len(db.match_players) == 2 and not db.ledger


async def test_winner_match_pays_in_reward_order(db):
    a, b, c = db.add_player(5), db.add_player(), db.add_player()
    mid = await persist(
        db,
        [mp(a, 1, "FINISHED", 100.0, winner=True), mp(b, 2, "FINISHED", 90.0),
         mp(c, 3, "DNF", None, 50.0)],
        winner=a,
    )
    res = await pay(db, mid)
    assert res.status == "PAID" and not res.already_paid
    assert db.matches[mid]["payment_status"] == "PAID"
    a_types = [o.reward_type for o in res.rewards if o.player_id == a]
    assert a_types == ["participation", "win", "accuracy_bonus"]
    assert [r["granted"] for r in db.reward_rows(a)] == [40, 120, 40]
    assert db.players[a] == 205 and db.players[b] == 40 and db.players[c] == 40
    assert res.balances == db.players
    assert db.match_players[(mid, a)]["coins_granted"] == 200
    assert all(not o.capped for o in res.rewards)
    assert any(k == f"reward:{mid}:{a}:win" for k in db.ledger)


async def test_paid_short_circuit_changes_nothing(db):
    mid, a, b = await two_player_win(db)
    first = await pay(db, mid)
    before = copy.deepcopy((db.players, db.ledger))
    again = await pay(db, mid)
    assert again.already_paid and again.status == "PAID"
    assert sorted((o.player_id, o.reward_type, o.granted) for o in again.rewards) == sorted(
        (o.player_id, o.reward_type, o.granted) for o in first.rewards
    )
    assert (db.players, db.ledger) == before


async def test_players_locked_in_ascending_order(db):
    pids = [db.add_player() for _ in range(4)]
    rows = [mp(p, i + 1, "FINISHED", winner=(i == 0)) for i, p in enumerate(reversed(pids))]
    mid = await persist(db, rows, winner=rows[0].player_id)
    await pay(db, mid)
    assert db.lock_orders == [sorted(db.lock_orders[0], key=str)]
    assert set(db.lock_orders[0]) == set(pids)


@pytest.mark.parametrize(
    "used,expected,capped",
    [
        (0, [40, 120, 40], [False, False, False]),
        (500, [40, 60, 0], [False, True, True]),
        (560, [40, 0, 0], [False, True, True]),
        (600, [0, 0, 0], [True, True, True]),
    ],
)
async def test_cap_full_partial_zero(db, used, expected, capped):
    mid, a, _ = await two_player_win(db)
    if used:
        db.add_ledger(a, "reward:old:x:win", "reward", used, NOW - timedelta(minutes=10))
    res = await pay(db, mid)
    mine = [o for o in res.rewards if o.player_id == a]
    assert [o.granted for o in mine] == expected
    assert [o.capped for o in mine] == capped
    assert [o.requested for o in mine] == [40, 120, 40]
    # capped entries are still written, balance moves by granted only
    assert len([r for r in db.reward_rows(a) if r["entry_type"] == "reward"]) == 3 + (1 if used else 0)
    assert db.players[a] == sum(expected)


async def test_cap_window_excludes_old_rewards_and_non_rewards(db):
    mid, a, _ = await two_player_win(db)
    db.add_ledger(a, "reward:old:x:win", "reward", 600, NOW - timedelta(minutes=61))
    db.add_ledger(a, f"starting_balance:{a}", "starting_balance", 600)
    db.add_ledger(a, f"purchase:{a}:abc", "purchase", 600)
    res = await pay(db, mid)
    assert sum(o.granted for o in res.rewards if o.player_id == a) == 200


async def test_cap_across_concurrent_matches_never_exceeded(db):
    a = db.add_player()
    mids = []
    for _ in range(4):
        o = db.add_player()
        mids.append(
            await persist(db, [mp(a, 1, "FINISHED", winner=True), mp(o, 2, "DNF", None, 50.0)],
                          winner=a)
        )
    results = await asyncio.gather(*[pay(db, m) for m in mids])
    assert db.players[a] == 600
    assert sum(r.granted for res in results for r in res.rewards if r.player_id == a) == 600
    assert sum(r["granted"] for r in db.reward_rows(a)) == 600
    assert any(r.capped for res in results for r in res.rewards)


async def test_ledger_conflict_does_not_double_credit(db):
    mid, a, _ = await two_player_win(db)
    db.add_ledger(a, f"reward:{mid}:{a}:participation", "reward", 10)
    res = await pay(db, mid)
    assert db.players[a] == 160  # win 120 + bonus 40 only
    part = next(o for o in res.rewards if o.player_id == a and o.reward_type == "participation")
    assert part.granted == 10


async def test_reprocessing_never_tops_up_capped_reward(db):
    mid, a, _ = await two_player_win(db)
    db.add_ledger(a, "reward:old:x:win", "reward", 600, NOW - timedelta(minutes=10))
    await pay(db, mid)
    assert db.players[a] == 0
    db.ledger["reward:old:x:win"]["created_at"] = NOW - timedelta(hours=3)
    db.matches[mid]["payment_status"] = "UNPAID"
    res = await pay(db, mid)
    assert db.players[a] == 0
    assert all(o.granted == 0 and o.capped for o in res.rewards if o.player_id == a)
    assert db.matches[mid]["payment_status"] == "PAID"


async def test_nobody_finished_sets_paid_with_zero_coins(db):
    a, b = db.add_player(), db.add_player()
    mid = await persist(db, [mp(a, 1, "DNF", None, 80.0), mp(b, 2, "DNF", None, 60.0)])
    res = await pay(db, mid)
    assert res.status == "PAID" and res.rewards == []
    assert not db.ledger and db.players[a] == 0 and db.players[b] == 0
    assert db.matches[mid]["payment_status"] == "PAID"
    assert db.match_players[(mid, a)]["coins_granted"] == 0


async def test_transient_error_retried_then_succeeds(db):
    mid, a, _ = await two_player_win(db)
    db.fail_queue = [asyncpg.SerializationError(), asyncpg.DeadlockDetectedError()]
    res = await pay(db, mid)
    assert db.attempts == 3 and res.status == "PAID"
    assert db.players[a] == 200 and len(db.reward_rows(a)) == 3


async def test_exhausted_retries_leave_unpaid_and_unchanged(db):
    mid, a, b = await two_player_win(db)
    db.fail_queue = [asyncpg.SerializationError()] * 4
    with pytest.raises(asyncpg.SerializationError):
        await pay(db, mid)
    assert db.attempts == 4
    assert db.matches[mid]["payment_status"] == "UNPAID"
    assert db.matches[mid]["payment_attempts"] == 1
    assert db.players[a] == 0 and db.players[b] == 0 and not db.ledger
    # later reprocessing succeeds
    await pay(db, mid)
    assert db.matches[mid]["payment_status"] == "PAID" and db.players[a] == 200


async def test_non_transient_error_not_retried_and_rolled_back(db):
    mid, a, _ = await two_player_win(db)
    db.fail_queue = [asyncpg.DataError()]
    with pytest.raises(asyncpg.DataError):
        await pay(db, mid)
    assert db.attempts == 1 and db.matches[mid]["payment_status"] == "UNPAID"
    assert not db.ledger


async def test_unknown_match(db):
    with pytest.raises(rewards_repo.MatchNotFound):
        await pay(db, uuid4())
