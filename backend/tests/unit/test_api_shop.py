"""Shop, inventory and purchase routes (Req 27.4, 28.1-28.3, 28.12, 29.3, 40.6)."""

from __future__ import annotations

import uuid

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import shop
from app.api.errors import install_error_handlers
from app.deps import require_player
from app.repositories.players_repo import PlayerProfile
from app.services.economy_service import (
    EconomyError,
    PurchaseOutcome,
    ShopItem,
    ShopView,
)

PID = uuid.uuid4()
SECRET = "tok-secret-value"


class FakeEconomy:
    def __init__(self) -> None:
        self.error: str | None = None
        self.replayed = False
        self.calls: list[tuple] = []

    async def get_shop(self, player_id):
        return ShopView(
            [ShopItem("FLIP_CURSE", "Flips.", 5, 50), ShopItem("DOUBLE_TAP_CURSE", "Taps.", 7, 60)],
            100,
            {"FLIP_CURSE": 2, "DOUBLE_TAP_CURSE": 0},
        )

    async def purchase(self, player_id, purchase_id, power, quantity):
        self.calls.append((player_id, purchase_id, power, quantity))
        if self.error:
            raise EconomyError(self.error, "internal detail should not leak")
        return PurchaseOutcome(50, {"FLIP_CURSE": 3}, self.replayed)


def make(authed: bool = True) -> tuple[TestClient, FakeEconomy]:
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(shop.router)
    eco = FakeEconomy()
    app.state.economy_service = eco
    if authed:
        app.dependency_overrides[require_player] = lambda: PlayerProfile(PID, "Ghoul_1", 100, {})
    return TestClient(app), eco


BODY = {"purchase_id": "p" * 16, "power": "FLIP_CURSE", "quantity": 1}


def test_shop_contents():
    c, _ = make()
    r = c.get("/api/shop")
    assert r.status_code == 200
    b = r.json()
    assert b["prices"] == {"FLIP_CURSE": 50, "DOUBLE_TAP_CURSE": 60}
    assert b["durations"] == {"FLIP_CURSE": 5, "DOUBLE_TAP_CURSE": 7}
    assert b["items"][0]["description"] == "Flips."
    assert b["coin_balance"] == 100 and b["inventory"]["FLIP_CURSE"] == 2


def test_inventory():
    c, _ = make()
    r = c.get("/api/inventory")
    assert r.status_code == 200
    assert r.json() == {"inventory": {"FLIP_CURSE": 2, "DOUBLE_TAP_CURSE": 0}}


def test_purchase_success_and_replay():
    c, eco = make()
    r = c.post("/api/purchases", json=BODY)
    assert r.status_code == 200
    assert r.json() == {
        "coin_balance": 50, "inventory": {"FLIP_CURSE": 3}, "replayed": False, "capped": False,
    }
    assert eco.calls[0] == (PID, "p" * 16, "FLIP_CURSE", 1)
    eco.replayed = True
    r = c.post("/api/purchases", json=BODY)
    assert r.status_code == 200 and r.json()["replayed"] is True


@pytest.mark.parametrize(
    "code,status",
    [
        ("invalid_purchase_id", 400),
        ("invalid_purchase_request", 400),
        ("insufficient_balance", 402),
        ("purchase_id_conflict", 409),
        ("inventory_cap_exceeded", 409),
        ("in_match", 423),
        ("rate_limited", 429),
        ("player_not_found", 401),
        ("something_else", 500),
    ],
)
def test_error_code_mapping(code, status):
    c, eco = make()
    eco.error = code
    r = c.post("/api/purchases", json=BODY)
    assert r.status_code == status
    body = r.json()
    assert set(body) == {"error_code", "message"}
    assert "internal detail" not in r.text
    if code == "something_else":
        assert body["error_code"] == "internal_error"
    else:
        assert body["error_code"] == code


def test_auth_required():
    c, _ = make(authed=False)
    # Real require_player needs app.state.auth_service; no header -> 401 before it is used.
    for r in (c.get("/api/shop"), c.get("/api/inventory"), c.post("/api/purchases", json=BODY)):
        assert r.status_code == 401
        assert r.json()["error_code"] == "unauthorized"


def test_invalid_body_400_without_echo():
    c, eco = make()
    for bad in (
        {},
        {"purchase_id": SECRET, "power": "FLIP_CURSE", "quantity": "many"},
        {"purchase_id": 5, "power": "FLIP_CURSE", "quantity": 1},
        {"purchase_id": "x" * 500, "power": "FLIP_CURSE", "quantity": 1},
    ):
        r = c.post("/api/purchases", json=bad)
        assert r.status_code == 400
        assert r.json()["error_code"] == "validation_error"
        assert SECRET not in r.text and "x" * 50 not in r.text
    assert eco.calls == []


def test_no_tokens_in_responses():
    c, _ = make()
    headers = {"Authorization": f"Bearer {SECRET}"}
    for r in (
        c.get("/api/shop", headers=headers),
        c.get("/api/inventory", headers=headers),
        c.post("/api/purchases", json=BODY, headers=headers),
    ):
        assert SECRET not in r.text
