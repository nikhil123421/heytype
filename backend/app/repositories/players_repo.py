"""Players repository (parameterised SQL only). Requirements 1.1, 1.4, 1.6, 2.5.

Functions take an asyncpg connection (or compatible) so callers control the
transaction. Only token hashes are ever written (Req 1.6).
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Mapping
from uuid import UUID

import asyncpg

from app.domain import economy
from app.repositories import db, inventory_repo, ledger_repo, purchases_repo

USERNAME_LOWER_CONSTRAINT = "players_username_lower_unique"


@dataclass(frozen=True)
class PlayerRecord:
    """Stored player row (includes the token hash, never the raw token)."""

    player_id: UUID
    username: str
    token_hash: str
    coin_balance: int


@dataclass(frozen=True)
class PlayerProfile:
    """Player data safe to return to the client (no token, no hash)."""

    player_id: UUID
    username: str
    coin_balance: int
    inventory: dict[str, int] = field(default_factory=dict)
    is_guest: bool = False
    account: str = "legacy"  # "google" is resolved by the session endpoint (needs migration 0009)


def _record(row: Any) -> PlayerRecord:
    return PlayerRecord(
        player_id=row["player_id"],
        username=row["username"],
        token_hash=row["token_hash"],
        coin_balance=int(row["coin_balance"]),
    )


async def create_player_with_starting_balance(
    conn: Any, username: str, token_hash: str, starting_balance: int
) -> PlayerRecord:
    """Insert the player and its starting-balance ledger credit.

    Must run inside one transaction (Req 1.1, 2.5). A duplicate username
    (case-insensitive) raises ``asyncpg.UniqueViolationError``.
    """
    row = await conn.fetchrow(
        "INSERT INTO players (username, token_hash, coin_balance) VALUES ($1, $2, $3) "
        "RETURNING player_id, username, token_hash, coin_balance",
        username,
        token_hash,
        starting_balance,
    )
    record = _record(row)
    await ledger_repo.insert_starting_balance(conn, record.player_id, starting_balance)
    return record


async def get_by_auth_user_id(conn: Any, auth_user_id: UUID) -> PlayerRecord | None:
    """Lookup by Supabase user id (migration 0009)."""
    row = await conn.fetchrow(
        "SELECT player_id, username, token_hash, coin_balance FROM players "
        "WHERE auth_user_id = $1",
        auth_user_id,
    )
    return _record(row) if row else None


async def get_auth_user_id(conn: Any, player_id: UUID) -> UUID | None:
    """Supabase user id of a player; None for legacy rows or if 0009 is not applied."""
    try:
        return await conn.fetchval(
            "SELECT auth_user_id FROM players WHERE player_id = $1", player_id
        )
    except asyncpg.UndefinedColumnError:
        return None


async def create_google_player(
    conn: Any, username: str, token_hash: str, starting_balance: int, auth_user_id: UUID
) -> PlayerRecord:
    """Insert a Google-linked player and its starting-balance credit (one transaction)."""
    row = await conn.fetchrow(
        "INSERT INTO players (username, token_hash, coin_balance, auth_user_id) "
        "VALUES ($1, $2, $3, $4) "
        "RETURNING player_id, username, token_hash, coin_balance",
        username,
        token_hash,
        starting_balance,
        auth_user_id,
    )
    record = _record(row)
    await ledger_repo.insert_starting_balance(conn, record.player_id, starting_balance)
    return record


async def set_token_hash(conn: Any, player_id: UUID, token_hash: str) -> None:
    """Rotate the session token hash (signs out other devices)."""
    await conn.execute(
        "UPDATE players SET token_hash = $2 WHERE player_id = $1", player_id, token_hash
    )


async def get_by_username(conn: Any, username: str) -> PlayerRecord | None:
    """Case-insensitive lookup by username (display name only, Req 1.8)."""
    row = await conn.fetchrow(
        "SELECT player_id, username, token_hash, coin_balance FROM players "
        "WHERE username_lower = lower($1)",
        username,
    )
    return _record(row) if row else None


async def get_by_token_hash(conn: Any, token_hash: str) -> PlayerRecord | None:
    """Lookup by stored token hash (Req 1.4, 1.5)."""
    row = await conn.fetchrow(
        "SELECT player_id, username, token_hash, coin_balance FROM players "
        "WHERE token_hash = $1",
        token_hash,
    )
    return _record(row) if row else None


async def rename_player(conn: Any, player_id: UUID, username: str) -> PlayerRecord:
    """Change a display name; the unique ``username_lower`` index enforces fairness."""
    row = await conn.fetchrow(
        "UPDATE players SET username = $2 WHERE player_id = $1 "
        "RETURNING player_id, username, token_hash, coin_balance",
        player_id,
        username,
    )
    if row is None:
        raise PlayerNotFound("player not found")
    return _record(row)


async def get_inventory(conn: Any, player_id: UUID) -> dict[str, int]:
    """Charges per Power for a Player."""
    rows = await conn.fetch(
        "SELECT power, charges FROM inventory WHERE player_id = $1", player_id
    )
    return {r["power"]: int(r["charges"]) for r in rows}


# --- Purchase transaction (Req 28, 34.6) -------------------------------------

PURCHASE_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
PURCHASES_PK_CONSTRAINT = "purchases_pkey"


class PurchaseError(Exception):
    """Base class of purchase rejections. ``code`` is the stable error code."""

    code = "purchase_error"

    def __init__(self, message: str = "") -> None:
        super().__init__(message or self.code)


class InvalidPurchaseId(PurchaseError):
    code = "invalid_purchase_id"  # Req 28.3


class InvalidPurchaseRequest(PurchaseError):
    code = "invalid_purchase_request"  # unknown Power or bad quantity (Req 28.5)


class InsufficientBalance(PurchaseError):
    code = "insufficient_balance"  # Req 28.4


class InventoryCapExceeded(PurchaseError):
    code = "inventory_cap_exceeded"  # Req 28.6


class PurchaseIdConflict(PurchaseError):
    code = "purchase_id_conflict"  # Req 28.8


class PlayerNotFound(PurchaseError):
    code = "player_not_found"


@dataclass(frozen=True)
class PurchaseResult:
    """Outcome of a successful purchase (Req 28.11 data).

    ``replayed`` is True when the Purchase_Id was already recorded with the same
    Power and quantity; nothing was charged again. The balance and inventory
    are the current stored values.
    """

    coin_balance: int
    inventory: dict[str, int]
    replayed: bool = False


def validate_purchase_request(
    purchase_id: Any,
    power: Any,
    quantity: Any,
    price_table: Mapping[str, int],
    quantity_min: int = 1,
    quantity_max: int = 10,
) -> int:
    """Validate shape before any database work; return the total cost.

    Raises ``InvalidPurchaseId`` (Req 28.3) or ``InvalidPurchaseRequest`` (Req 28.5).
    """
    if not isinstance(purchase_id, str) or not PURCHASE_ID_PATTERN.fullmatch(purchase_id):
        raise InvalidPurchaseId("invalid purchase id")
    if isinstance(quantity, bool) or not isinstance(quantity, int):
        raise InvalidPurchaseRequest("quantity must be an integer")
    if not quantity_min <= quantity <= quantity_max:
        raise InvalidPurchaseRequest("quantity out of range")
    total = economy.purchase_total(power, quantity, price_table) if isinstance(power, str) else None
    if total is None:
        raise InvalidPurchaseRequest("unknown power")
    return total


async def lock_player_balance(conn: Any, player_id: UUID) -> int:
    """``SELECT ... FOR UPDATE`` on the player row; return the balance.

    Serializes every writer of this Player's balance (Req 28.10, 34.6).
    """
    row = await conn.fetchrow(
        "SELECT coin_balance FROM players WHERE player_id = $1 FOR UPDATE", player_id
    )
    if row is None:
        raise PlayerNotFound("player not found")
    return int(row["coin_balance"])


async def debit_balance(conn: Any, player_id: UUID, amount: int) -> int:
    """Subtract ``amount`` from the balance; return the new balance. The CHECK >= 0 backstops."""
    value = await conn.fetchval(
        "UPDATE players SET coin_balance = coin_balance - $2 "
        "WHERE player_id = $1 RETURNING coin_balance",
        player_id,
        amount,
    )
    return int(value)


async def _purchase_in_tx(
    conn: Any,
    player_id: UUID,
    purchase_id: str,
    power: str,
    quantity: int,
    total_cost: int,
    inventory_cap: int,
) -> PurchaseResult:
    balance = await lock_player_balance(conn, player_id)

    existing = await purchases_repo.get_purchase(conn, player_id, purchase_id)
    if existing is not None:
        if existing.power == power and existing.quantity == quantity:
            inventory = await inventory_repo.get_inventory(conn, player_id)
            return PurchaseResult(balance, inventory, replayed=True)
        raise PurchaseIdConflict("purchase id conflict")

    if balance < total_cost:
        raise InsufficientBalance("insufficient balance")
    owned = await inventory_repo.get_charges(conn, player_id, power)
    if owned + quantity > inventory_cap:
        raise InventoryCapExceeded("inventory cap exceeded")

    new_balance = await debit_balance(conn, player_id, total_cost)
    await inventory_repo.add_charges(conn, player_id, power, quantity)
    await purchases_repo.insert_purchase(conn, player_id, purchase_id, power, quantity, total_cost)
    await ledger_repo.insert_purchase_debit(conn, player_id, purchase_id, total_cost)
    inventory = await inventory_repo.get_inventory(conn, player_id)
    return PurchaseResult(new_balance, inventory)


def _is_purchase_id_race(exc: BaseException) -> bool:
    """Unique violation on purchases or on the purchase ledger key (lost same-id race)."""
    if not isinstance(exc, asyncpg.UniqueViolationError):
        return False
    name = getattr(exc, "constraint_name", None)
    return name in (PURCHASES_PK_CONSTRAINT, "transaction_ledger_reference_key_key")


async def purchase_power_charges(
    pool: Any,
    player_id: UUID,
    purchase_id: str,
    power: str,
    quantity: int,
    *,
    price_table: Mapping[str, int],
    quantity_min: int = 1,
    quantity_max: int = 10,
    inventory_cap: int = 99,
    retries: int = db.DEFAULT_RETRIES,
    backoff: float = db.BACKOFF_BASE_SECONDS,
) -> PurchaseResult:
    """Buy ``quantity`` charges of ``power`` in one atomic transaction (Req 28.2).

    The price is read from ``price_table`` at call time (Req 27.5). Transient
    database errors are retried by ``db.run_in_transaction`` (up to 3 retries);
    every rejection raises a ``PurchaseError`` after rollback, so a rejected
    purchase never consumes the Purchase_Id (Req 28.9). The row lock makes
    concurrent same-Purchase_Id requests serialize, so the second replays; if a
    unique violation still surfaces (transaction aborted, so it cannot be
    re-read inside) the whole transaction is run once more and takes the replay
    path. Any other database failure propagates with stored values unchanged
    (Req 2.3).
    """
    total_cost = validate_purchase_request(
        purchase_id, power, quantity, price_table, quantity_min, quantity_max
    )

    async def run(conn: Any) -> PurchaseResult:
        return await _purchase_in_tx(
            conn, player_id, purchase_id, power, quantity, total_cost, inventory_cap
        )

    try:
        return await db.run_in_transaction(pool, run, retries=retries, backoff=backoff)
    except asyncpg.UniqueViolationError as exc:
        if not _is_purchase_id_race(exc):
            raise
        return await db.run_in_transaction(pool, run, retries=retries, backoff=backoff)


async def lock_players_ascending(conn: Any, player_ids: list[UUID]) -> dict[UUID, int]:
    """Lock the given player rows in ascending id order; return id -> balance (Req 26.5).

    Missing players are simply absent from the result.
    """
    ordered = sorted(set(player_ids), key=str)
    rows = await conn.fetch(
        "SELECT player_id, coin_balance FROM players "
        "WHERE player_id = ANY($1::uuid[]) ORDER BY player_id FOR UPDATE",
        ordered,
    )
    return {r["player_id"]: int(r["coin_balance"]) for r in rows}


async def credit_balance(conn: Any, player_id: UUID, amount: int) -> int:
    """Add ``amount`` to the balance; return the new balance."""
    value = await conn.fetchval(
        "UPDATE players SET coin_balance = coin_balance + $2 "
        "WHERE player_id = $1 RETURNING coin_balance",
        player_id,
        amount,
    )
    return int(value)


async def get_balances(conn: Any, player_ids: list[UUID]) -> dict[UUID, int]:
    """Current balances (no lock)."""
    rows = await conn.fetch(
        "SELECT player_id, coin_balance FROM players WHERE player_id = ANY($1::uuid[])",
        list(player_ids),
    )
    return {r["player_id"]: int(r["coin_balance"]) for r in rows}
