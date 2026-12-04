"""Lifetime statistics and match history reads (parameterised SQL only). Requirement 30.

Statistics are derived from ``match_players``, which 8.4 writes in the same
transaction as the reward credits (Req 30.3), so no separate counters exist.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any
from uuid import UUID

DEFAULT_HISTORY_LIMIT = 20


@dataclass(frozen=True)
class LifetimeStats:
    matches_played: int
    wins: int
    win_rate: float  # percent, one decimal
    best_wpm: float
    average_wpm: float
    average_accuracy: float
    total_coins_earned: int  # all modes: coins actually received
    ai_matches_played: int = 0  # vs-AI matches are excluded from every other total
    ai_wins: int = 0


@dataclass(frozen=True)
class MatchHistoryEntry:
    match_id: UUID
    date: Any  # closed_at timestamp
    placement: int
    wpm: float | None
    accuracy: float | None
    player_count: int
    coins_granted: int
    result: str
    # Timed matches (Req 43.18); None for legacy rows (matches.passage_ids IS NULL).
    correct_chars: int | None = None
    duration_seconds: int | None = None
    mode: str = "MULTIPLAYER"
    ai_difficulty: str | None = None


# Timed matches (Req 43.18, 30 amended): WPM and accuracy statistics use FINISHED rows
# (Full_Time_Players) only; a DNF match still counts in matches_played.
_WPM_ELIGIBLE = "(mp.result = 'FINISHED')"


async def get_lifetime_stats(conn: Any, player_id: UUID) -> LifetimeStats:
    """Aggregate statistics for one Player (Req 30.1, 30.5, 30.7)."""
    row = await conn.fetchrow(
        "SELECT count(*) AS played, "
        "count(*) FILTER (WHERE mp.is_winner) AS wins, "
        f"COALESCE(max(mp.wpm) FILTER (WHERE {_WPM_ELIGIBLE}), 0) AS best_wpm, "
        f"COALESCE(avg(mp.wpm) FILTER (WHERE {_WPM_ELIGIBLE}), 0) AS avg_wpm, "
        f"COALESCE(avg(mp.accuracy) FILTER (WHERE {_WPM_ELIGIBLE}), 0) AS avg_accuracy, "
        "COALESCE(sum(mp.coins_granted) FILTER (WHERE m.mode = 'MULTIPLAYER'), 0) AS coins "
        "FROM match_players mp JOIN matches m ON m.match_id = mp.match_id "
        "WHERE mp.player_id = $1 AND m.payment_status = 'PAID' AND m.mode = 'MULTIPLAYER'",
        player_id,
    )
    ai = await conn.fetchrow(
        "SELECT count(*) AS played, count(*) FILTER (WHERE mp.is_winner) AS wins, "
        "COALESCE(sum(mp.coins_granted), 0) AS coins "
        "FROM match_players mp JOIN matches m ON m.match_id = mp.match_id "
        "WHERE mp.player_id = $1 AND m.payment_status = 'PAID' AND m.mode = 'AI'",
        player_id,
    )
    played = int(row["played"])
    wins = int(row["wins"])
    return LifetimeStats(
        matches_played=played,
        wins=wins,
        win_rate=round(100.0 * wins / played, 1) if played else 0.0,
        best_wpm=round(float(row["best_wpm"]), 1),
        average_wpm=round(float(row["avg_wpm"]), 1),
        average_accuracy=round(float(row["avg_accuracy"]), 1),
        total_coins_earned=int(row["coins"]) + int(ai["coins"]),
        ai_matches_played=int(ai["played"]),
        ai_wins=int(ai["wins"]),
    )


async def list_recent_matches(
    conn: Any, player_id: UUID, limit: int = DEFAULT_HISTORY_LIMIT
) -> list[MatchHistoryEntry]:
    """The Player's most recent Matches, newest first (Req 30.2)."""
    rows = await conn.fetch(
        "SELECT m.match_id, m.closed_at, mp.rank, "
        "CASE WHEN mp.result = 'FINISHED' THEN mp.wpm END AS wpm, "
        "mp.accuracy, mp.coins_granted, mp.result, "
        "CASE WHEN m.passage_ids IS NULL THEN NULL ELSE mp.correct_chars END AS correct_chars, "
        "CASE WHEN m.passage_ids IS NULL THEN NULL ELSE m.duration_seconds END AS duration_seconds, "
        "m.mode, m.ai_difficulty, "
        "(SELECT count(*) FROM match_players x WHERE x.match_id = m.match_id) "
        "+ (CASE WHEN m.mode = 'AI' THEN 1 ELSE 0 END) AS player_count "
        "FROM match_players mp JOIN matches m ON m.match_id = mp.match_id "
        "WHERE mp.player_id = $1 AND m.payment_status = 'PAID' "
        "ORDER BY m.closed_at DESC, m.match_id LIMIT $2",
        player_id,
        limit,
    )
    return [
        MatchHistoryEntry(
            match_id=r["match_id"],
            date=r["closed_at"],
            placement=int(r["rank"]),
            wpm=None if r["wpm"] is None else float(r["wpm"]),
            accuracy=None if r["accuracy"] is None else float(r["accuracy"]),
            player_count=int(r["player_count"]),
            coins_granted=int(r["coins_granted"]),
            result=r["result"],
            correct_chars=None if r["correct_chars"] is None else int(r["correct_chars"]),
            duration_seconds=None if r["duration_seconds"] is None else int(r["duration_seconds"]),
            mode=r["mode"],
            ai_difficulty=r["ai_difficulty"],
        )
        for r in rows
    ]
