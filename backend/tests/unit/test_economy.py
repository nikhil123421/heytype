from app.config import GameConfig
from app.domain.economy import (
    apply_caps_in_order,
    apply_reward_cap,
    price_of,
    purchase_key,
    purchase_total,
    reward_key,
    starting_balance_key,
)

TABLE = GameConfig.defaults().reward_table


def test_cap_full_partial_zero():
    assert apply_reward_cap(25, 0, 100) == (25, False)
    assert apply_reward_cap(25, 90, 100) == (10, True)
    assert apply_reward_cap(25, 100, 100) == (0, True)
    assert apply_reward_cap(25, 150, 100) == (0, True)
    assert apply_reward_cap(0, 100, 100) == (0, False)


def test_caps_in_order_and_zero_entries_kept():
    res = apply_caps_in_order({"accuracy_bonus": 15, "win": 25, "participation": 10}, 60, 100)
    assert [r.reward_type for r in res] == ["participation", "win", "accuracy_bonus"]
    assert [(r.requested, r.granted, r.capped) for r in res] == [
        (10, 10, False), (25, 25, True) if False else (25, 25, False), (15, 5, True)]
    res = apply_caps_in_order({"participation": 10, "win": 25}, 100, 100)
    assert [(r.granted, r.capped) for r in res] == [(0, True), (0, True)]


def test_price_lookup():
    table = GameConfig.defaults().price_table
    assert price_of("PHANTOM_FINGERS", table) == 100
    assert price_of("NOPE", table) is None
    assert purchase_total("BLOOD_TAX", 3, table) == 600
    assert purchase_total("NOPE", 3, table) is None


def test_ledger_keys():
    assert starting_balance_key("p") == "starting_balance:p"
    assert reward_key("m", "p", "win") == "reward:m:p:win"
    assert purchase_key("p", "id") == "purchase:p:id"
