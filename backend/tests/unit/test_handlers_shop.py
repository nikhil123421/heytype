"""Socket.IO purchase handler (11.5)."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any
from uuid import UUID, uuid4

import pytest

from app.config import GameConfig, Settings
from app.realtime.budget import EventBudget
from app.realtime.handlers_shop import register_shop_handlers
from app.realtime.server import RealtimeServer
from app.services.economy_service import EconomyError, PurchaseOutcome

PLAYER = uuid4()
GOOD_ID = "purchase-id-0123456789"


class FakeSio:
    def __init__(self) -> None:
        self.handlers: dict[str, Any] = {}

    def on(self, event: str, handler: Any) -> None:
        self.handlers[event] = handler

    async def emit(self, *a: Any, **k: Any) -> None: ...

    async def disconnect(self, sid: str) -> None: ...


class FakeEconomy:
    def __init__(self) -> None:
        self.calls: list[tuple] = []
        self.result: Any = PurchaseOutcome(50, {"FLIP_CURSE": 1}, False)

    async def purchase(self, player_id: UUID, purchase_id: Any, power: Any, quantity: Any):
        self.calls.append((player_id, purchase_id, power, quantity))
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


def make():
    sio = FakeSio()
    state = SimpleNamespace(game_config=GameConfig.defaults(), settings=Settings(DATABASE_URL="x", TOKEN_HASH_KEY="y"))
    server = RealtimeServer(sio, state)  # type: ignore[arg-type]
    server.channels.bind("s1", str(PLAYER))
    cfg = state.game_config
    server._budgets["s1"] = EventBudget(
        0.0, cfg["event_budget_per_second"], cfg["event_budget_consecutive_intervals"]
    )
    eco = FakeEconomy()
    register_shop_handlers(server, SimpleNamespace(economy_service=eco))
    return sio.handlers["purchase"], eco


def payload(**over: Any) -> dict:
    p = {"purchase_id": GOOD_ID, "power": "FLIP_CURSE", "quantity": 1}
    p.update(over)
    return p


async def test_success_ack() -> None:
    h, eco = make()
    res = await h("s1", payload(quantity=3))
    assert res == {"ok": True, "coin_balance": 50, "inventory": {"FLIP_CURSE": 1}, "replayed": False}
    assert eco.calls == [(PLAYER, GOOD_ID, "FLIP_CURSE", 3)]


async def test_replayed_flag() -> None:
    h, eco = make()
    eco.result = PurchaseOutcome(10, {}, True)
    assert (await h("s1", payload()))["replayed"] is True


@pytest.mark.parametrize(
    "code",
    [
        "rate_limited", "in_match", "invalid_purchase_id", "invalid_purchase_request",
        "insufficient_balance", "inventory_cap_exceeded", "purchase_id_conflict", "player_not_found",
    ],
)
async def test_error_codes_mapped(code: str) -> None:
    h, eco = make()
    eco.result = EconomyError(code, "secret internal detail")
    res = await h("s1", payload())
    assert res["ok"] is False and res["error_code"] == code
    assert "secret" not in res["message"]


async def test_unmapped_economy_error_is_internal() -> None:
    h, eco = make()
    eco.result = EconomyError("weird", "x")
    assert (await h("s1", payload()))["error_code"] == "internal_error"


async def test_unexpected_exception_is_internal_error() -> None:
    h, eco = make()
    eco.result = RuntimeError("postgres://user:pw@host/db")
    res = await h("s1", payload())
    assert res["error_code"] == "internal_error"
    assert "postgres" not in str(res)


async def test_invalid_payload_does_not_echo() -> None:
    h, eco = make()
    for bad in (None, "x", payload(quantity="SECRET-VAL"), payload(quantity=True), {"power": "SECRET-VAL"}):
        res = await h("s1", bad)
        assert res["error_code"] == "invalid_payload"
        assert "SECRET" not in str(res)
    assert eco.calls == []


async def test_player_from_binding_not_payload() -> None:
    h, eco = make()
    await h("s1", payload(player_id=str(uuid4())))
    assert eco.calls[0][0] == PLAYER


async def test_unbound_sid_rejected() -> None:
    h, eco = make()
    res = await h("nobody", payload())
    assert res["ok"] is False and eco.calls == []
