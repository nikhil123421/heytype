"""Unit tests for the purchase transaction and inventory/purchases repos (fake DB, no Postgres)."""

from __future__ import annotations

import asyncio
import copy
from contextlib import asynccontextmanager
from uuid import uuid4

import asyncpg
import pytest

from app.config import POWERS, GameConfig
from app.repositories import inventory_repo, players_repo
from app.repositories.players_repo import (
    InsufficientBalance,
    InvalidPurchaseId,
    InvalidPurchaseRequest,
    InventoryCapExceeded,
    PurchaseIdConflict,
)

PRICES = GameConfig.defaults().price_table  # 100 each (PHANTOM_FINGERS, SHADOW_FLICKER)
PID_OK = "purchase-id-0000001"  # 19 chars


class FakeDB:
    """Shared state plus per-player row locks held until the transaction ends."""

    def __init__(self) -> None:
        self.players: dict = {}
        self.inventory: dict = {}
        self.purchases: dict = {}
        self.ledger: dict = {}
        self.locks: dict = {}
        self.fail_queue: list[Exception] = []  # raised at the first statement of an attempt
        self.attempts = 0
        self.lock_order: list = []

    def snapshot(self):
        return copy.deepcopy((self.players, self.inventory, self.purchases, self.ledger))

    def restore(self, snap) -> None:
        self.players, self.inventory, self.purchases, self.ledger = snap

    def add_player(self, balance: int):
        pid = uuid4()
        self.players[pid] = balance
        self.locks[pid] = asyncio.Lock()
        return pid


class FakeConn:
    def __init__(self, db: FakeDB) -> None:
        self.db = db
        self.held: list[asyncio.Lock] = []
        self.first = True

    @asynccontextmanager
    async def transaction(self, **kwargs):
        self.snap = self.db.snapshot()
        self.db.attempts += 1
        try:
            yield
        except BaseException:
            self.db.restore(self.snap)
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

    async def fetchrow(self, sql: str, *a):
        self._maybe_fail()
        await asyncio.sleep(0)
        if sql.startswith("SELECT coin_balance FROM players") and "FOR UPDATE" in sql:
            lock = self.db.locks.get(a[0])
            if lock is None:
                return None
            await lock.acquire()
            self.held.append(lock)
            self.snap = self.db.snapshot()  # state as of lock acquisition
            self.db.lock_order.append(a[0])
            return {"coin_balance": self.db.players[a[0]]}
        if sql.startswith("SELECT power, quantity, total_cost FROM purchases"):
            row = self.db.purchases.get((a[0], a[1]))
            return None if row is None else dict(row)
        raise AssertionError(sql)

    async def fetchval(self, sql: str, *a):
        self._maybe_fail()
        await asyncio.sleep(0)
        if sql.startswith("UPDATE players SET coin_balance"):
            new = self.db.players[a[0]] - a[1]
            if new < 0:
                raise asyncpg.CheckViolationError("coin_balance")
            self.db.players[a[0]] = new
            return new
        if sql.startswith("SELECT charges FROM inventory"):
            return self.db.inventory.get((a[0], a[1]))
        if sql.startswith("INSERT INTO inventory"):
            new = self.db.inventory.get((a[0], a[1]), 0) + a[2]
            if new > 99:
                raise asyncpg.CheckViolationError("charges")
            self.db.inventory[(a[0], a[1])] = new
            return new
        if sql.startswith("UPDATE inventory SET charges = charges - 1"):
            cur = self.db.inventory.get((a[0], a[1]), 0)
            if cur < 1:
                return None
            self.db.inventory[(a[0], a[1])] = cur - 1
            return cur - 1
        raise AssertionError(sql)

    async def fetch(self, sql: str, *a):
        self._maybe_fail()
        assert sql.startswith("SELECT power, charges FROM inventory")
        return [
            {"power": p, "charges": c} for (pl, p), c in self.db.inventory.items() if pl == a[0]
        ]

    async def execute(self, sql: str, *a):
        self._maybe_fail()
        if sql.startswith("INSERT INTO purchases"):
            key = (a[0], a[1])
            if key in self.db.purchases:
                raise asyncpg.UniqueViolationError("dup")
            self.db.purchases[key] = {"power": a[2], "quantity": a[3], "total_cost": a[4]}
        elif sql.startswith("INSERT INTO transaction_ledger"):
            if a[1] in self.db.ledger:
                raise asyncpg.UniqueViolationError("dup")
            self.db.ledger[a[1]] = {"player_id": a[0], "amount": a[2], "direction": "debit"}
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


async def buy(db, pid, purchase_id=PID_OK, power="PHANTOM_FINGERS", qty=1, **kw):
    return await players_repo.purchase_power_charges(
        FakePool(db), pid, purchase_id, power, qty, price_table=PRICES, backoff=0, **kw
    )


async def test_success_writes_all_effects(db):
    pid = db.add_player(400)
    res = await buy(db, pid, qty=2)
    assert res.coin_balance == 200 and not res.replayed
    assert res.inventory["PHANTOM_FINGERS"] == 2 and res.inventory["SHADOW_FLICKER"] == 0
    assert db.players[pid] == 200
    assert db.inventory[(pid, "PHANTOM_FINGERS")] == 2
    assert db.purchases[(pid, PID_OK)] == {"power": "PHANTOM_FINGERS", "quantity": 2, "total_cost": 200}
    assert db.ledger[f"purchase:{pid}:{PID_OK}"]["amount"] == 200


async def test_insufficient_balance_leaves_state_and_id_reusable(db):
    pid = db.add_player(90)
    with pytest.raises(InsufficientBalance):
        await buy(db, pid)
    assert db.players[pid] == 90 and not db.inventory and not db.purchases and not db.ledger
    db.players[pid] = 100
    assert (await buy(db, pid)).coin_balance == 0  # same Purchase_Id usable after a rejection


@pytest.mark.parametrize(
    "kwargs,exc",
    [
        ({"purchase_id": "short"}, InvalidPurchaseId),
        ({"purchase_id": "x" * 65}, InvalidPurchaseId),
        ({"purchase_id": "bad id with spaces!!"}, InvalidPurchaseId),
        ({"power": "NOPE"}, InvalidPurchaseRequest),
        ({"qty": 0}, InvalidPurchaseRequest),
        ({"qty": 11}, InvalidPurchaseRequest),
        ({"qty": 1.5}, InvalidPurchaseRequest),
        ({"qty": True}, InvalidPurchaseRequest),
    ],
)
async def test_invalid_requests_rejected_before_db(db, kwargs, exc):
    pid = db.add_player(1000)
    with pytest.raises(exc):
        await buy(db, pid, **kwargs)
    assert db.attempts == 0 and db.players[pid] == 1000


async def test_inventory_cap(db):
    pid = db.add_player(10_000)
    db.inventory[(pid, "PHANTOM_FINGERS")] = 95
    with pytest.raises(InventoryCapExceeded):
        await buy(db, pid, qty=5)
    assert db.inventory[(pid, "PHANTOM_FINGERS")] == 95 and db.players[pid] == 10_000
    res = await buy(db, pid, qty=4)
    assert res.inventory["PHANTOM_FINGERS"] == 99


async def test_identical_replay_does_not_charge_again(db):
    pid = db.add_player(400)
    await buy(db, pid, qty=2)
    res = await buy(db, pid, qty=2)
    assert res.replayed and res.coin_balance == 200 and res.inventory["PHANTOM_FINGERS"] == 2
    assert len(db.ledger) == 1 and len(db.purchases) == 1


@pytest.mark.parametrize("power,qty", [("PHANTOM_FINGERS", 3), ("SHADOW_FLICKER", 2)])
async def test_conflicting_reuse_rejected_without_charge(db, power, qty):
    pid = db.add_player(1000)
    await buy(db, pid, qty=2)
    with pytest.raises(PurchaseIdConflict):
        await buy(db, pid, power=power, qty=qty)
    assert db.players[pid] == 800 and db.inventory == {(pid, "PHANTOM_FINGERS"): 2}
    assert len(db.ledger) == 1


async def test_unknown_player(db):
    with pytest.raises(players_repo.PlayerNotFound):
        await buy(db, uuid4())


async def test_concurrent_purchases_never_overdraw(db):
    pid = db.add_player(220)  # covers two of five 100-coin purchases
    results = await asyncio.gather(
        *[buy(db, pid, purchase_id=f"purchase-id-{i:08d}") for i in range(5)],
        return_exceptions=True,
    )
    ok = [r for r in results if not isinstance(r, Exception)]
    bad = [r for r in results if isinstance(r, InsufficientBalance)]
    assert len(ok) == 2 and len(bad) == 3
    assert db.players[pid] == 20 and db.inventory[(pid, "PHANTOM_FINGERS")] == 2
    assert len(db.ledger) == 2


async def test_concurrent_same_purchase_id_charges_once(db):
    pid = db.add_player(1000)
    results = await asyncio.gather(*[buy(db, pid) for _ in range(4)])
    assert sum(1 for r in results if r.replayed) == 3
    assert db.players[pid] == 900 and len(db.ledger) == 1


async def test_transient_error_retried_then_succeeds(db):
    pid = db.add_player(200)
    db.fail_queue = [asyncpg.SerializationError(), asyncpg.DeadlockDetectedError()]
    res = await buy(db, pid)
    assert res.coin_balance == 100 and db.attempts == 3 and len(db.ledger) == 1


async def test_transient_error_exhausts_retries_and_leaves_state(db):
    pid = db.add_player(100)
    db.fail_queue = [asyncpg.SerializationError()] * 4
    with pytest.raises(asyncpg.SerializationError):
        await buy(db, pid)
    assert db.attempts == 4 and db.players[pid] == 100 and not db.ledger


async def test_non_transient_error_not_retried(db):
    pid = db.add_player(100)
    db.fail_queue = [asyncpg.DataError()]
    with pytest.raises(asyncpg.DataError):
        await buy(db, pid)
    assert db.attempts == 1 and db.players[pid] == 100


async def test_unique_violation_on_race_reruns_into_replay(db):
    pid = db.add_player(400)
    await buy(db, pid)
    # Simulate a lost race: first attempt hits the purchases PK, second sees the row.
    err = asyncpg.UniqueViolationError()
    err.constraint_name = "purchases_pkey"
    db.fail_queue = [err]
    res = await buy(db, pid)
    assert res.replayed and db.players[pid] == 300


async def test_unrelated_unique_violation_propagates(db):
    pid = db.add_player(200)
    db.fail_queue = [asyncpg.UniqueViolationError()]
    with pytest.raises(asyncpg.UniqueViolationError):
        await buy(db, pid)
    assert db.attempts == 1


async def test_inventory_read_zero_fills(db):
    pid = db.add_player(0)
    db.inventory[(pid, "SHADOW_FLICKER")] = 3
    inv = await inventory_repo.get_inventory(FakeConn(db), pid)
    assert inv == {**{p: 0 for p in POWERS}, "SHADOW_FLICKER": 3}


async def test_deduct_one_charge(db):
    pid = db.add_player(0)
    db.inventory[(pid, "PHANTOM_FINGERS")] = 1
    conn = FakeConn(db)
    assert await inventory_repo.deduct_one_charge(conn, pid, "PHANTOM_FINGERS") == 0
    assert await inventory_repo.deduct_one_charge(conn, pid, "PHANTOM_FINGERS") is None
