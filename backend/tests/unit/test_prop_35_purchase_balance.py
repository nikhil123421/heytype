# Feature: hextype-mvp, Property 35: Coin balance never goes negative under any purchase sequence
# Feature: hextype-mvp, Property 34: Purchase_Id replay is idempotent and conflicting reuse is rejected without charge
"""Property tests over the in-memory purchase rules (GuestStore.purchase).

GuestStore applies the same validation as the database path
(players_repo.validate_purchase_request + balance, cap and Purchase_Id checks),
so a random sequence of purchases checks those rules without a database.
Validates Requirements 28.3-28.8 and 45.2.
"""

from __future__ import annotations

from hypothesis import given, settings
from hypothesis import strategies as st

from app.config import POWERS
from app.repositories import players_repo
from app.services.guest_store import GuestStore

PRICES = {p: (100 if i < 3 else 150 if i < 8 else 200) for i, p in enumerate(POWERS)}
CAP = 99
QMIN, QMAX = 1, 10
START = 300

purchase_ids = st.sampled_from([f"purchase{n:010d}" for n in range(6)])  # few ids, so replays happen
powers = st.one_of(st.sampled_from(POWERS), st.just("FLIP_CURSE"), st.just(""))
quantities = st.one_of(st.integers(min_value=-2, max_value=12), st.just(True))
ops = st.lists(st.tuples(purchase_ids, powers, quantities), max_size=40)


def _buy(store: GuestStore, pid: str, op: tuple):
    purchase_id, power, qty = op
    return store.purchase(
        pid, purchase_id, power, qty,
        price_table=PRICES, quantity_min=QMIN, quantity_max=QMAX, inventory_cap=CAP,
    )


@settings(max_examples=300, deadline=None)
@given(ops=ops, start=st.integers(min_value=0, max_value=2000))
def test_balance_and_inventory_follow_a_simple_ledger(ops, start):
    store = GuestStore()
    guest = store.create("prop_buyer", "hash-prop", start)
    pid = guest.player_id

    balance = start
    inventory = {p: 0 for p in POWERS}
    applied: dict[str, tuple[str, int]] = {}

    for op in ops:
        purchase_id, power, qty = op
        try:
            new_balance, new_inventory, replayed = _buy(store, pid, op)
        except players_repo.PurchaseError:
            # A rejection never changes anything.
            assert store.get(pid).coin_balance == balance
            assert all(store.charges(pid, p) == inventory[p] for p in POWERS)
            continue

        if replayed:
            # Property 34: an identical replay returns the same state and charges nothing.
            assert applied[purchase_id] == (power, qty)
            assert new_balance == balance
        else:
            assert purchase_id not in applied
            cost = PRICES[power] * qty
            balance -= cost
            inventory[power] += qty
            applied[purchase_id] = (power, qty)

        assert new_balance == balance
        assert {p: new_inventory.get(p, 0) for p in POWERS} == inventory

        # Property 35 and the inventory cap.
        assert balance >= 0
        assert all(0 <= n <= CAP for n in inventory.values())

    # The ledger reconciles: start = balance + everything actually bought.
    spent = sum(PRICES[p] * q for p, q in applied.values())
    assert store.get(pid).coin_balance == start - spent >= 0


@settings(max_examples=200, deadline=None)
@given(first=st.tuples(st.sampled_from(POWERS), st.integers(QMIN, QMAX)),
       second=st.tuples(st.sampled_from(POWERS), st.integers(QMIN, QMAX)))
def test_conflicting_reuse_of_a_purchase_id_is_rejected_without_charge(first, second):
    store = GuestStore()
    pid = store.create("prop_conflict", "hash-c", 10_000).player_id
    _buy(store, pid, ("purchaseconflict01", *first))
    before = (store.get(pid).coin_balance, {p: store.charges(pid, p) for p in POWERS})
    if second == first:
        _, _, replayed = _buy(store, pid, ("purchaseconflict01", *second))
        assert replayed
    else:
        try:
            _buy(store, pid, ("purchaseconflict01", *second))
            raise AssertionError("conflicting reuse was accepted")
        except players_repo.PurchaseIdConflict:
            pass
    assert (store.get(pid).coin_balance, {p: store.charges(pid, p) for p in POWERS}) == before
