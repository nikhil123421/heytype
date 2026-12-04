"""Transaction_Ledger access (parameterised SQL only). Requirements 2.5, 1.1."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from app.domain import economy


def starting_balance_key(player_id: UUID | str) -> str:
    """Reference key of a Player's starting-balance credit."""
    return f"starting_balance:{player_id}"


def purchase_ledger_key(player_id: UUID | str, purchase_id: str) -> str:
    """Reference key of a purchase debit (Req 28.2)."""
    return economy.purchase_key(str(player_id), purchase_id)


async def insert_purchase_debit(
    conn: Any, player_id: UUID, purchase_id: str, amount: int
) -> None:
    """Record the purchase debit. Call inside the purchase transaction (Req 28.2)."""
    await conn.execute(
        "INSERT INTO transaction_ledger "
        "(player_id, reference_key, entry_type, direction, requested_amount, granted_amount, capped) "
        "VALUES ($1, $2, 'purchase', 'debit', $3, $3, false)",
        player_id,
        purchase_ledger_key(player_id, purchase_id),
        amount,
    )


async def insert_starting_balance(conn: Any, player_id: UUID, amount: int) -> None:
    """Record the starting-balance credit. Call inside the player-creation transaction."""
    await conn.execute(
        "INSERT INTO transaction_ledger "
        "(player_id, reference_key, entry_type, direction, requested_amount, granted_amount, capped) "
        "VALUES ($1, $2, 'starting_balance', 'credit', $3, $3, false)",
        player_id,
        starting_balance_key(player_id),
        amount,
    )


# --- Match reward entries (Req 25.9, 26.4, 26.6, 26.9) ----------------------

def reward_ledger_key(match_id: UUID | str, player_id: UUID | str, reward_type: str) -> str:
    """Reference key of one Match_Reward credit."""
    return economy.reward_key(str(match_id), str(player_id), reward_type)


async def sum_granted_rewards_in_window(
    conn: Any, player_id: UUID, as_of: Any, window_minutes: int, mode: str | None = None
) -> int:
    """Granted Match_Reward total in the ``window_minutes`` before ``as_of``.

    Only ``entry_type = 'reward'`` rows count, so the starting balance and
    purchases are excluded (Req 26.9). Plain aggregate: the caller must hold
    the player row lock, which serializes all reward credits of the player.
    """
    if mode is not None:
        # Separate caps per mode: only payouts of matches of this ``mode`` count.
        value = await conn.fetchval(
            "SELECT COALESCE(SUM(l.granted_amount), 0) FROM transaction_ledger l "
            "JOIN matches m ON m.match_id::text = split_part(l.reference_key, ':', 2) "
            "WHERE l.player_id = $1 AND l.entry_type = 'reward' AND m.mode = $4 "
            "AND l.created_at > $2::timestamptz - make_interval(mins => $3::int)",
            player_id,
            as_of,
            window_minutes,
            mode,
        )
        return int(value)
    value = await conn.fetchval(
        "SELECT COALESCE(SUM(granted_amount), 0) FROM transaction_ledger "
        "WHERE player_id = $1 AND entry_type = 'reward' "
        # Explicit casts: an untyped "$2 - interval" is inferred as interval - interval,
        # which makes the comparison "timestamptz > interval" fail on a real server.
        "AND created_at > $2::timestamptz - make_interval(mins => $3::int)",
        player_id,
        as_of,
        window_minutes,
    )
    return int(value)


async def insert_reward_credit(
    conn: Any,
    player_id: UUID,
    match_id: UUID,
    reward_type: str,
    requested: int,
    granted: int,
    capped: bool,
    created_at: Any,
) -> bool:
    """Insert a reward ledger entry; False when the reference key already exists.

    The entry is written even when ``granted`` is 0 (Req 26.7). The caller
    credits the balance only when this returns True.
    """
    entry_id = await conn.fetchval(
        "INSERT INTO transaction_ledger "
        "(player_id, reference_key, entry_type, direction, requested_amount, granted_amount, capped, created_at) "
        "VALUES ($1, $2, 'reward', 'credit', $3, $4, $5, $6) "
        "ON CONFLICT (reference_key) DO NOTHING RETURNING entry_id",
        player_id,
        reward_ledger_key(match_id, player_id, reward_type),
        requested,
        granted,
        capped,
        created_at,
    )
    return entry_id is not None


async def get_reward_entry(
    conn: Any, match_id: UUID, player_id: UUID, reward_type: str
) -> Any:
    """Existing reward entry (requested_amount, granted_amount, capped) or None."""
    return await conn.fetchrow(
        "SELECT requested_amount, granted_amount, capped FROM transaction_ledger "
        "WHERE reference_key = $1",
        reward_ledger_key(match_id, player_id, reward_type),
    )


async def list_match_rewards(conn: Any, match_id: UUID) -> list[Any]:
    """All reward entries of a Match (reference_key, player_id, amounts, capped)."""
    return await conn.fetch(
        "SELECT player_id, reference_key, requested_amount, granted_amount, capped "
        "FROM transaction_ledger WHERE entry_type = 'reward' AND reference_key LIKE $1 "
        "ORDER BY entry_id",
        f"reward:{match_id}:%",
    )
