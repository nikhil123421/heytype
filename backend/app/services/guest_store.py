"""In-memory guest profiles ("play without saving").

Nothing here touches the database. A guest lives in server memory until it
calls ``POST /api/auth/guest/end``, or ``ttl_seconds`` (30 min) after its last
socket disconnected / last HTTP request, or until the process restarts.
All business rules (purchase validation, reward cap) reuse the pure functions
used by the database path.
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping, Optional

from app.config import POWERS
from app.domain import economy
from app.repositories import players_repo

GUEST_PREFIX = "guest-"
GUEST_TTL_SECONDS = 30 * 60


def is_guest_id(player_id: Any) -> bool:
    return isinstance(player_id, str) and player_id.startswith(GUEST_PREFIX)


@dataclass
class GuestProfile:
    player_id: str
    username: str
    token_hash: str
    coin_balance: int
    inventory: dict[str, int] = field(default_factory=lambda: {p: 0 for p in POWERS})
    # (timestamp, granted, mode) of paid rewards, for the Reward_Cap window.
    reward_history: list[tuple[float, int, str]] = field(default_factory=list)
    purchases: dict[str, tuple[str, int]] = field(default_factory=dict)
    last_seen: float = 0.0
    connected: bool = False
    is_guest: bool = True
    account: str = "guest"


class GuestStore:
    def __init__(
        self,
        *,
        ttl_seconds: float = GUEST_TTL_SECONDS,
        clock: Callable[[], float] = time.monotonic,
        wall_clock: Callable[[], float] = time.time,
    ) -> None:
        self._ttl = ttl_seconds
        self._clock = clock
        self._wall = wall_clock
        self._by_hash: dict[str, GuestProfile] = {}
        self._by_id: dict[str, GuestProfile] = {}
        self._names: dict[str, str] = {}  # username_lower -> player_id

    def __len__(self) -> int:
        return len(self._by_id)

    # -- lifecycle ----------------------------------------------------------

    def username_taken(self, username: str) -> bool:
        return username.lower() in self._names

    def create(self, username: str, token_hash: str, starting_balance: int) -> GuestProfile:
        """Create a guest. Caller validated the name and checked ``username_taken``."""
        guest = GuestProfile(
            player_id=f"{GUEST_PREFIX}{uuid.uuid4()}",
            username=username,
            token_hash=token_hash,
            coin_balance=starting_balance,
            last_seen=self._clock(),
        )
        self._by_hash[token_hash] = guest
        self._by_id[guest.player_id] = guest
        self._names[username.lower()] = guest.player_id
        return guest

    def get_by_hash(self, token_hash: str, *, touch: bool = True) -> Optional[GuestProfile]:
        guest = self._by_hash.get(token_hash)
        if guest is None:
            return None
        if self._expired(guest):
            self.remove(guest.player_id)
            return None
        if touch:
            guest.last_seen = self._clock()
        return guest

    def get(self, player_id: str) -> Optional[GuestProfile]:
        return self._by_id.get(player_id)

    def remove(self, player_id: str) -> bool:
        guest = self._by_id.pop(player_id, None)
        if guest is None:
            return False
        self._by_hash.pop(guest.token_hash, None)
        if self._names.get(guest.username.lower()) == player_id:
            del self._names[guest.username.lower()]
        return True

    def rename(self, player_id: str, username: str) -> Optional[GuestProfile]:
        """Rename an active guest while maintaining the case-insensitive name index."""
        guest = self._by_id.get(player_id)
        if guest is None or (self.username_taken(username) and guest.username.lower() != username.lower()):
            return None
        self._names.pop(guest.username.lower(), None)
        guest.username = username
        self._names[username.lower()] = player_id
        return guest

    def mark_connected(self, player_id: str) -> None:
        guest = self._by_id.get(player_id)
        if guest is not None:
            guest.connected = True
            guest.last_seen = self._clock()

    def mark_disconnected(self, player_id: str) -> None:
        guest = self._by_id.get(player_id)
        if guest is not None:
            guest.connected = False
            guest.last_seen = self._clock()

    def _expired(self, guest: GuestProfile) -> bool:
        return not guest.connected and self._clock() - guest.last_seen > self._ttl

    def sweep(self) -> int:
        """Drop expired guests; return how many."""
        stale = [g.player_id for g in self._by_id.values() if self._expired(g)]
        for pid in stale:
            self.remove(pid)
        return len(stale)

    # -- economy ------------------------------------------------------------

    def purchase(
        self,
        player_id: str,
        purchase_id: Any,
        power: Any,
        quantity: Any,
        *,
        price_table: Mapping[str, int],
        quantity_min: int,
        quantity_max: int,
        inventory_cap: int,
    ) -> tuple[int, dict[str, int], bool]:
        """Same rules as ``players_repo.purchase_power_charges``; raises its ``PurchaseError``s.

        Returns ``(coin_balance, inventory, replayed)``. No awaits: atomic on the event loop.
        """
        total = players_repo.validate_purchase_request(
            purchase_id, power, quantity, price_table, quantity_min, quantity_max
        )
        guest = self._by_id.get(player_id)
        if guest is None:
            raise players_repo.PlayerNotFound("player not found")
        existing = guest.purchases.get(purchase_id)
        if existing is not None:
            if existing == (power, quantity):
                return guest.coin_balance, dict(guest.inventory), True
            raise players_repo.PurchaseIdConflict("purchase id conflict")
        if guest.coin_balance < total:
            raise players_repo.InsufficientBalance("insufficient balance")
        if guest.inventory.get(power, 0) + quantity > inventory_cap:
            raise players_repo.InventoryCapExceeded("inventory cap exceeded")
        guest.coin_balance -= total
        guest.inventory[power] = guest.inventory.get(power, 0) + quantity
        guest.purchases[purchase_id] = (power, quantity)
        return guest.coin_balance, dict(guest.inventory), False

    def charges(self, player_id: str, power: str) -> int:
        guest = self._by_id.get(player_id)
        return guest.inventory.get(power, 0) if guest else 0

    def deduct_one_charge(self, player_id: str, power: str) -> Optional[int]:
        guest = self._by_id.get(player_id)
        if guest is None or guest.inventory.get(power, 0) < 1:
            return None
        guest.inventory[power] -= 1
        return guest.inventory[power]

    def pay_reward(
        self,
        player_id: str,
        reward_type: str,
        requested: int,
        *,
        mode: str,
        cap: int,
        window_minutes: int,
    ) -> Optional[tuple[int, bool]]:
        """Apply the Reward_Cap window and credit. Returns ``(granted, capped)``,
        or None when the guest no longer exists."""
        guest = self._by_id.get(player_id)
        if guest is None:
            return None
        now = self._wall()
        horizon = now - window_minutes * 60
        guest.reward_history = [h for h in guest.reward_history if h[0] > horizon]
        is_ai = mode == "AI"
        used = sum(g for _, g, m in guest.reward_history if (m == "AI") == is_ai)
        granted, capped = economy.apply_reward_cap(requested, used, cap)
        if granted > 0:
            guest.coin_balance += granted
            guest.reward_history.append((now, granted, "AI" if is_ai else "MULTIPLAYER"))
        return granted, capped
