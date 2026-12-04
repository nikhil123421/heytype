"""Matches / match_players access (parameterised SQL only). Requirements 8.4, 26.1, 39.4.

Only read/write primitives. The reward payment transaction itself (task 8.4)
builds on ``lock_match_payment`` and ``get_match_players``.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Sequence
from uuid import UUID


@dataclass(frozen=True)
class MatchPlayerRow:
    """Per-Player result of a closed Match (columns of ``match_players``)."""

    player_id: UUID
    rank: int
    result: str  # 'FINISHED' | 'DNF'
    wpm: float | None
    accuracy: float | None
    peak_progress: float  # percent, 0-100
    elapsed_typing_seconds: float | None
    is_winner: bool = False
    coins_granted: int = 0
    # Reward types decided at closure from UNROUNDED values (Req 9.12, 25, 26.1).
    entitlements: tuple[str, ...] = ()
    # Timed matches (Req 43.18): Correct_Prefix length at closure / DNF instant; 0 for legacy rows.
    correct_chars: int = 0


async def insert_closed_match(
    conn: Any,
    match_id: UUID,
    room_code: str,
    passage_id: str,
    winner_id: UUID | None,
    started_at: datetime,
    closed_at: datetime,
    players: Sequence[MatchPlayerRow],
    duration_seconds: int = 120,
    passage_ids: Sequence[str] | None = None,
    mode: str = "MULTIPLAYER",
    ai_difficulty: str | None = None,
) -> bool:
    """Persist a closed Match and its rows with payment_status UNPAID (Req 26.1).

    ``mode``/``ai_difficulty`` are the migration 0008 columns ('AI' matches persist only
    the human's row).

    ``duration_seconds`` and ``passage_ids`` are the timed-match columns of migration
    0005 (Req 43.18); ``passage_ids=None`` stores NULL (legacy single-passage match).

    Idempotent: returns False (writing nothing more) if the match already exists.
    Call inside one transaction.
    """
    inserted = await conn.fetchval(
        "INSERT INTO matches (match_id, room_code, passage_id, winner_id, started_at, closed_at, "
        "payment_status, duration_seconds, passage_ids, mode, ai_difficulty) "
        "VALUES ($1, $2, $3, $4, $5, $6, 'UNPAID', $7, $8, $9, $10) "
        "ON CONFLICT (match_id) DO NOTHING RETURNING match_id",
        match_id,
        room_code,
        passage_id,
        winner_id,
        started_at,
        closed_at,
        duration_seconds,
        None if passage_ids is None else list(passage_ids),
        mode,
        ai_difficulty,
    )
    if inserted is None:
        return False
    for p in players:
        await conn.execute(
            "INSERT INTO match_players (match_id, player_id, rank, result, wpm, accuracy, "
            "peak_progress, elapsed_typing_seconds, coins_granted, is_winner, entitled_rewards, "
            "correct_chars) "
            "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
            match_id,
            p.player_id,
            p.rank,
            p.result,
            p.wpm,
            p.accuracy,
            p.peak_progress,
            p.elapsed_typing_seconds,
            p.coins_granted,
            p.is_winner,
            list(p.entitlements),
            p.correct_chars,
        )
    return True


async def list_unpaid_match_ids(conn: Any, limit: int = 100) -> list[UUID]:
    """Closed Matches with payment_status UNPAID, oldest first (Req 39.4, 39.5)."""
    rows = await conn.fetch(
        "SELECT match_id FROM matches WHERE payment_status = 'UNPAID' "
        "ORDER BY closed_at, match_id LIMIT $1",
        limit,
    )
    return [r["match_id"] for r in rows]


async def lock_match_payment(conn: Any, match_id: UUID) -> str | None:
    """``SELECT payment_status ... FOR UPDATE``; None if the match does not exist (Req 26.5)."""
    row = await conn.fetchrow(
        "SELECT payment_status FROM matches WHERE match_id = $1 FOR UPDATE", match_id      
    )
    return row["payment_status"] if row else None


async def get_match_mode(conn: Any, match_id: UUID) -> tuple[str, str | None]:
    """``(mode, ai_difficulty)`` of a persisted Match; ('MULTIPLAYER', None) for old rows."""
    row = await conn.fetchrow(
        "SELECT mode, ai_difficulty FROM matches WHERE match_id = $1", match_id
    )
    if row is None:
        return "MULTIPLAYER", None
    return row["mode"], row["ai_difficulty"]


async def get_match_players(conn: Any, match_id: UUID) -> list[MatchPlayerRow]:
    """All per-Player rows of a Match, ordered by rank."""
    rows = await conn.fetch(
        "SELECT player_id, rank, result, wpm, accuracy, peak_progress, "
        "elapsed_typing_seconds, coins_granted, is_winner, entitled_rewards, correct_chars "
        "FROM match_players WHERE match_id = $1 ORDER BY rank",
        match_id,
    )
    return [
        MatchPlayerRow(
            player_id=r["player_id"],
            rank=int(r["rank"]),
            result=r["result"],
            wpm=None if r["wpm"] is None else float(r["wpm"]),
            accuracy=None if r["accuracy"] is None else float(r["accuracy"]),
            peak_progress=float(r["peak_progress"]),
            elapsed_typing_seconds=(
                None if r["elapsed_typing_seconds"] is None else float(r["elapsed_typing_seconds"])
            ),
            coins_granted=int(r["coins_granted"]),
            is_winner=bool(r["is_winner"]),
            entitlements=tuple(r["entitled_rewards"] or ()),
            correct_chars=int(r["correct_chars"] or 0),
        )
        for r in rows
    ]


async def persist_closed_match(
    pool: Any,
    match_id: UUID,
    room_code: str,
    passage_id: str,
    winner_id: UUID | None,
    started_at: datetime,
    closed_at: datetime,
    players: Sequence[MatchPlayerRow],
    duration_seconds: int = 120,
    passage_ids: Sequence[str] | None = None,
    *,
    mode: str = "MULTIPLAYER",
    ai_difficulty: str | None = None,
    retries: int = 3,
    backoff: float = 0.05,
) -> bool:
    """Persist a closed Match as UNPAID in one transaction, before any payment (Req 26.1).

    Idempotent (returns False if it already exists). Reward entitlements are not
    stored separately: they are a pure function of these frozen rows (Req 9.12)
    and are recomputed at payment time.
    """
    from app.repositories import db  # local import keeps module import-light

    async def run(conn: Any) -> bool:
        return await insert_closed_match(
            conn, match_id, room_code, passage_id, winner_id, started_at, closed_at, players,
            duration_seconds, passage_ids, mode, ai_difficulty,
        )

    return await db.run_in_transaction(pool, run, retries=retries, backoff=backoff)


async def set_coins_granted(conn: Any, match_id: UUID, player_id: UUID, coins: int) -> None:
    """Record the Coins actually granted to a player for this Match."""
    await conn.execute(
        "UPDATE match_players SET coins_granted = $3 WHERE match_id = $1 AND player_id = $2",
        match_id,
        player_id,
        coins,
    )


async def mark_paid(conn: Any, match_id: UUID) -> None:
    """Set payment_status PAID (call inside the payment transaction)."""
    await conn.execute(
        "UPDATE matches SET payment_status = 'PAID', payment_attempts = payment_attempts + 1 "
        "WHERE match_id = $1",
        match_id,
    )


async def record_failed_attempt(conn: Any, match_id: UUID) -> None:
    """Best-effort attempt counter bump after a failed payment (status stays UNPAID)."""
    await conn.execute(
        "UPDATE matches SET payment_attempts = payment_attempts + 1 "
        "WHERE match_id = $1 AND payment_status = 'UNPAID'",
        match_id,
    )
