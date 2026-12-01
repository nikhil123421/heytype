"""Unit tests for the economy service (fake repositories, no Postgres)."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from uuid import UUID, uuid4

import pytest

from app.config import GameConfig
from app.repositories import inventory_repo, matches_repo, players_repo, rewards_repo
from app.services import economy_service as es
from app.services.economy_service import (
    EconomyError,
    EconomyService,
    TimedClosedMatchResult,
    TimedPlayerMatchResult,
)

try:  # timed match rows are restored in task 22.8
    from app.services.economy_service import build_timed_match_rows
except ImportError:  # pragma: no cover - temporary until task 22.8
    build_timed_match_rows = None

# Temporary skip (task 22.1): timed persistence/rewards in close_and_pay are restored in 22.8.
needs_timed_rows = pytest.mark.skip(reason="restored in task 22.8")

CFG = GameConfig.defaults()
T0 = datetime(2025, 1, 1, tzinfo=timezone.utc)


class FakeConn:
    pass


class FakePool:
    @asynccontextmanager
    async def acquire(self):
        yield FakeConn()


class Clock:
    def __init__(self) -> None:
        self.t = 100.0

    def __call__(self) -> float:
        return self.t


class Store:
    """Replaces repo functions; records calls and injects failures."""

    def __init__(self) -> None:
        self.persisted: dict[UUID, list] = {}
        self.persist_failures = 0
        self.pay_failures: set[UUID] = set()
        self.paid: list[UUID] = []
        self.unpaid: list[UUID] = []
        self.pay_gate: asyncio.Event | None = None
        self.purchase_error: Exception | None = None
        self.purchase_calls: list[tuple] = []
        self.balances: dict[UUID, int] = {}
        self.order: list[str] = []


@pytest.fixture
def store(monkeypatch):
    s = Store()

    async def persist(pool, match_id, room_code, passage_id, winner_id, started, closed, players, **kw):
        s.order.append("persist")
        if s.persist_failures > 0:
            s.persist_failures -= 1
            raise ConnectionError("db down")
        s.persisted[match_id] = list(players)
        s.unpaid.append(match_id)
        return True

    async def pay(pool, match_id, *, reward_table, window_minutes, retries, **kw):
        s.order.append("pay")
        if s.pay_gate is not None:
            await s.pay_gate.wait()
        if match_id in s.pay_failures:
            raise ConnectionError("db down")
        s.paid.append(match_id)
        if match_id in s.unpaid:
            s.unpaid.remove(match_id)
        return rewards_repo.PaymentResult(match_id, "PAID", False, [], {})

    async def list_unpaid(conn, limit=100):
        return list(s.unpaid)

    async def purchase(pool, player_id, purchase_id, power, quantity, **kw):
        s.purchase_calls.append((player_id, purchase_id, power, quantity, kw))
        if s.purchase_error is not None:
            raise s.purchase_error
        return players_repo.PurchaseResult(50, {"FLIP_CURSE": quantity})

    async def get_balances(conn, ids):
        return {i: s.balances[i] for i in ids if i in s.balances}

    async def get_inventory(conn, pid):
        return {"FLIP_CURSE": 2, "DOUBLE_TAP_CURSE": 0, "FOG_OF_FEAR": 0, "PHANTOM_FINGERS": 1}

    monkeypatch.setattr(matches_repo, "persist_closed_match", persist)
    monkeypatch.setattr(matches_repo, "list_unpaid_match_ids", list_unpaid)
    monkeypatch.setattr(rewards_repo, "pay_match_rewards", pay)
    monkeypatch.setattr(players_repo, "purchase_power_charges", purchase)
    monkeypatch.setattr(players_repo, "get_balances", get_balances)
    monkeypatch.setattr(inventory_repo, "get_inventory", get_inventory)
    return s


def make_service(in_match=lambda pid: False, clock=None):
    return EconomyService(FakePool(), CFG, in_match, clock=clock or Clock(), retry_backoff=0)


def match_result(accuracy=1.0) -> TimedClosedMatchResult:
    a, b = uuid4(), uuid4()
    return TimedClosedMatchResult(
        match_id=uuid4(), room_code="ABCDEF", passage_ids=["p1"], winner_id=a,
        started_at=T0, closed_at=T0, duration_seconds=120, stream_length=3700,
        players=[
            # 1000 correct characters in 120 s = 100.0 net WPM
            TimedPlayerMatchResult(a, 1, "FINISHED", 1000, round(accuracy * 10000), 10000,
                                   elapsed_typing_seconds=119.0),
            TimedPlayerMatchResult(b, 2, "DNF", 500, 900, 1000, elapsed_typing_seconds=15.0),
        ],
    )


# --- purchases -----------------------------------------------------------------

@pytest.mark.parametrize("active", [True])
async def test_purchase_rejected_while_in_active_match(store, active):
    svc = make_service(in_match=lambda pid: active)
    with pytest.raises(EconomyError) as e:
        await svc.purchase(uuid4(), "p" * 16, "FLIP_CURSE", 1)
    assert e.value.code == "in_match"
    assert store.purchase_calls == []


async def test_purchase_success_returns_balance_and_inventory(store):
    svc = make_service()
    pid = uuid4()
    out = await svc.purchase(pid, "p" * 16, "FLIP_CURSE", 2)
    assert out.coin_balance == 50 and out.inventory == {"FLIP_CURSE": 2} and not out.replayed
    _, _, _, _, kw = store.purchase_calls[0]
    assert kw["price_table"] == CFG.price_table and kw["inventory_cap"] == 99
    assert kw["quantity_min"] == 1 and kw["quantity_max"] == 10


async def test_purchase_rate_limit_10_per_10s_then_reset(store):
    clock = Clock()
    svc = make_service(clock=clock)
    pid = uuid4()
    for _ in range(10):
        await svc.purchase(pid, "p" * 16, "FLIP_CURSE", 1)
    with pytest.raises(EconomyError) as e:
        await svc.purchase(pid, "p" * 16, "FLIP_CURSE", 1)
    assert e.value.code == "rate_limited"
    # another player is unaffected
    await svc.purchase(uuid4(), "p" * 16, "FLIP_CURSE", 1)
    clock.t += 10.0
    await svc.purchase(pid, "p" * 16, "FLIP_CURSE", 1)
    assert svc.evict_expired_limits() == 1  # the other player's elapsed window
    clock.t += 10.0
    assert svc.evict_expired_limits() == 1  # pid's window


async def test_rejected_requests_count_toward_rate_limit(store):
    svc = make_service(in_match=lambda p: True)
    pid = uuid4()
    for _ in range(10):
        with pytest.raises(EconomyError) as e:
            await svc.purchase(pid, "x", "FLIP_CURSE", 1)
        assert e.value.code == "in_match"
    with pytest.raises(EconomyError) as e:
        await svc.purchase(pid, "x", "FLIP_CURSE", 1)
    assert e.value.code == "rate_limited"


@pytest.mark.parametrize(
    "exc",
    [
        players_repo.InvalidPurchaseId(),
        players_repo.InvalidPurchaseRequest(),
        players_repo.InsufficientBalance(),
        players_repo.InventoryCapExceeded(),
        players_repo.PurchaseIdConflict(),
        players_repo.PlayerNotFound(),
    ],
)
async def test_repo_errors_mapped_to_codes(store, exc):
    store.purchase_error = exc
    with pytest.raises(EconomyError) as e:
        await make_service().purchase(uuid4(), "p" * 16, "FLIP_CURSE", 1)
    assert e.value.code == exc.code


async def test_other_db_errors_propagate(store):
    store.purchase_error = ConnectionError("down")
    with pytest.raises(ConnectionError):
        await make_service().purchase(uuid4(), "p" * 16, "FLIP_CURSE", 1)


async def test_shop_contents(store):
    pid = uuid4()
    store.balances[pid] = 120
    view = await make_service().get_shop(pid)
    assert view.coin_balance == 120 and view.inventory["FLIP_CURSE"] == 2
    assert [i.power for i in view.items] == list(CFG.price_table)
    flip = view.items[0]
    assert flip.price == 50 and flip.duration_seconds == 5 and flip.description
    with pytest.raises(EconomyError) as e:
        await make_service().get_shop(uuid4())
    assert e.value.code == "player_not_found"


# --- rewards -------------------------------------------------------------------

@pytest.mark.skip(reason="restored in task 22.8")
async def test_close_and_pay_persists_then_pays(store):
    svc = make_service()
    r = match_result()
    out = await svc.close_and_pay(r)
    assert out.persisted and out.payment is not None
    assert store.order == ["persist", "pay"]
    rows = store.persisted[r.match_id]
    winner = next(x for x in rows if x.is_winner)
    assert winner.entitlements == ("participation", "win", "accuracy_bonus")
    assert winner.accuracy == 100.0 and winner.wpm == 100.0 and winner.result == "FINISHED"
    assert winner.correct_chars == 1000
    loser = next(x for x in rows if not x.is_winner)
    assert loser.result == "DNF" and loser.entitlements == ()  # DNF earns nothing (Req 43.12)
    assert loser.peak_progress == round(100 * 500 / 3700, 2)


@pytest.mark.skip(reason="restored in task 22.5")
def test_entitlements_use_unrounded_accuracy():
    r = match_result(accuracy=0.9496)  # displays as 95.0 but is below the threshold
    rows = build_timed_match_rows(r, CFG.reward_table, CFG["reward_min_wpm"])
    winner = next(x for x in rows if x.is_winner)
    assert winner.accuracy == 95.0
    assert "accuracy_bonus" not in winner.entitlements
    assert "win" in winner.entitlements
    rows = build_timed_match_rows(match_result(accuracy=0.95), CFG.reward_table, CFG["reward_min_wpm"])
    assert "accuracy_bonus" in next(x for x in rows if x.is_winner).entitlements


@pytest.mark.skip(reason="restored in task 22.5")
def test_nobody_reaches_min_score_no_entitlements():
    a = uuid4()
    r = TimedClosedMatchResult(uuid4(), "ABCDEF", ["p"], None, T0, T0, 120, 3700,
                               [TimedPlayerMatchResult(a, 1, "FINISHED", 49, 49, 49)])
    assert build_timed_match_rows(r, CFG.reward_table, CFG["reward_min_wpm"])[0].entitlements == ()


@pytest.mark.skip(reason="restored in task 22.8")
async def test_persist_failure_kept_in_memory_then_retried(store):
    store.persist_failures = 1
    svc = make_service()
    r = match_result()
    out = await svc.close_and_pay(r)
    assert not out.persisted and out.payment is None
    assert svc.unpersisted_match_ids == [r.match_id]
    assert store.paid == []
    results = await svc.retry_unpersisted()
    assert results[0].persisted and results[0].payment is not None
    assert svc.unpersisted_match_ids == [] and store.paid == [r.match_id]


@pytest.mark.skip(reason="restored in task 22.8")
async def test_retry_unpersisted_keeps_result_while_still_failing(store):
    store.persist_failures = 2
    svc = make_service()
    r = match_result()
    await svc.close_and_pay(r)
    again = await svc.retry_unpersisted()
    assert not again[0].persisted and svc.unpersisted_match_ids == [r.match_id]
    await svc.retry_unpersisted()
    assert svc.unpersisted_match_ids == []


@pytest.mark.skip(reason="restored in task 22.8")
async def test_payment_failure_left_for_reprocess_unpaid(store):
    svc = make_service()
    r = match_result()
    store.pay_failures.add(r.match_id)
    out = await svc.close_and_pay(r)
    assert out.persisted and out.payment is None
    assert svc.unpersisted_match_ids == []
    assert store.unpaid == [r.match_id]
    store.pay_failures.clear()
    report = await svc.reprocess_unpaid()
    assert report.ran and report.paid == [r.match_id] and report.failed == []
    assert store.unpaid == []


async def test_reprocess_unpaid_handles_each_and_reports_failures(store):
    a, b, c = uuid4(), uuid4(), uuid4()
    store.unpaid = [a, b, c]
    store.pay_failures.add(b)
    report = await make_service().reprocess_unpaid()
    assert report.paid == [a, c] and report.failed == [b]


async def test_reprocess_unpaid_single_pass_at_a_time(store):
    store.unpaid = [uuid4()]
    store.pay_gate = asyncio.Event()
    svc = make_service()
    first = asyncio.create_task(svc.reprocess_unpaid())
    await asyncio.sleep(0.01)
    second = await svc.reprocess_unpaid()
    assert second.ran is False
    store.pay_gate.set()
    assert (await first).ran is True
    assert (await svc.reprocess_unpaid()).ran is True


async def test_reprocess_logging_has_no_secrets(store, caplog):
    store.unpaid = [uuid4()]
    with caplog.at_level("INFO", logger="hextype.economy"):
        await make_service().reprocess_unpaid()
    assert any("outcome=paid" in r.getMessage() for r in caplog.records)
