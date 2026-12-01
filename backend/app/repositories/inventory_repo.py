"""Inventory access (parameterised SQL only). Requirements 15.8, 28.2, 29.1, 29.3."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from app.config import POWERS


async def get_inventory(conn: Any, player_id: UUID) -> dict[str, int]:
    """Charges per Power read from the Database, zero for Powers with no row (Req 29.3)."""
    rows = await conn.fetch(
        "SELECT power, charges FROM inventory WHERE player_id = $1", player_id
    )
    out = {p: 0 for p in POWERS}
    for r in rows:
        out[r["power"]] = int(r["charges"])
    return out


async def get_charges(conn: Any, player_id: UUID, power: str) -> int:
    """Current charge count of one Power (0 when there is no row)."""
    value = await conn.fetchval(
        "SELECT charges FROM inventory WHERE player_id = $1 AND power = $2",
        player_id,
        power,
    )
    return int(value) if value is not None else 0


async def add_charges(conn: Any, player_id: UUID, power: str, quantity: int) -> int:
    """Upsert ``charges += quantity``; return the new count. Call inside a transaction."""
    value = await conn.fetchval(
        "INSERT INTO inventory (player_id, power, charges) VALUES ($1, $2, $3) "
        "ON CONFLICT (player_id, power) DO UPDATE "
        "SET charges = inventory.charges + EXCLUDED.charges "
        "RETURNING charges",
        player_id,
        power,
        quantity,
    )
    return int(value)


async def deduct_one_charge(conn: Any, player_id: UUID, power: str) -> int | None:
    """Deduct exactly one charge if at least one is owned.

    Returns the new count, or ``None`` when no charge was available (the
    ``charges >= 0`` CHECK is never reached). Used later by Power activation
    (Req 15.2(j), 15.5, 15.8).
    """
    value = await conn.fetchval(
        "UPDATE inventory SET charges = charges - 1 "
        "WHERE player_id = $1 AND power = $2 AND charges >= 1 "
        "RETURNING charges",
        player_id,
        power,
    )
    return int(value) if value is not None else None
