"""Purchases table access: idempotency records (parameterised SQL only). Req 28.7-28.9, 34.7."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any
from uuid import UUID


@dataclass(frozen=True)
class PurchaseRecord:
    player_id: UUID
    purchase_id: str
    power: str
    quantity: int
    total_cost: int


async def get_purchase(conn: Any, player_id: UUID, purchase_id: str) -> PurchaseRecord | None:
    """Lookup by (player_id, purchase_id)."""
    row = await conn.fetchrow(
        "SELECT power, quantity, total_cost FROM purchases "
        "WHERE player_id = $1 AND purchase_id = $2",
        player_id,
        purchase_id,
    )
    if row is None:
        return None
    return PurchaseRecord(
        player_id, purchase_id, row["power"], int(row["quantity"]), int(row["total_cost"])
    )


async def insert_purchase(
    conn: Any, player_id: UUID, purchase_id: str, power: str, quantity: int, total_cost: int
) -> None:
    """Record a successful purchase. A duplicate raises ``asyncpg.UniqueViolationError``."""
    await conn.execute(
        "INSERT INTO purchases (player_id, purchase_id, power, quantity, total_cost) "
        "VALUES ($1, $2, $3, $4, $5)",
        player_id,
        purchase_id,
        power,
        quantity,
        total_cost,
    )
