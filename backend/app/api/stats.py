"""GET /api/stats and GET /api/matches (Req 30.1, 30.2, 30.5, 30.6, 30.7).

Router registration in ``main.py`` belongs to task 12.3:
``app.include_router(stats.router)``. Both routes require ``require_player``.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel

from app.deps import require_player
from app.repositories import stats_repo
from app.repositories.players_repo import PlayerProfile

router = APIRouter()


class StatsResponse(BaseModel):
    matches_played: int
    wins: int
    win_rate: float
    best_wpm: float
    average_wpm: float
    average_accuracy: float
    total_coins_earned: int
    ai_matches_played: int = 0
    ai_wins: int = 0
    guest: bool = False


class MatchEntry(BaseModel):
    match_id: str
    date: str
    placement: int
    wpm: float | None
    accuracy: float | None
    player_count: int
    coins_granted: int
    result: str
    mode: str = "MULTIPLAYER"
    ai_difficulty: str | None = None


class MatchesResponse(BaseModel):
    matches: list[MatchEntry]
    guest: bool = False


def _date(value: Any) -> str:
    return value.isoformat() if isinstance(value, datetime) else str(value)


@router.get("/api/stats", response_model=StatsResponse)
async def get_stats(
    request: Request, player: PlayerProfile = Depends(require_player)
) -> StatsResponse:
    if getattr(player, "is_guest", False):  # guests are not saved: no records
        return StatsResponse(
            matches_played=0, wins=0, win_rate=0.0, best_wpm=0.0, average_wpm=0.0,
            average_accuracy=0.0, total_coins_earned=0, guest=True,
        )
    async with request.app.state.db_pool.acquire() as conn:
        s = await stats_repo.get_lifetime_stats(conn, player.player_id)
    return StatsResponse(
        matches_played=s.matches_played,
        wins=s.wins,
        win_rate=s.win_rate,
        best_wpm=s.best_wpm,
        average_wpm=s.average_wpm,
        average_accuracy=s.average_accuracy,
        total_coins_earned=s.total_coins_earned,
        ai_matches_played=s.ai_matches_played,
        ai_wins=s.ai_wins,
    )


@router.get("/api/matches", response_model=MatchesResponse)
async def get_matches(
    request: Request,
    limit: int = Query(stats_repo.DEFAULT_HISTORY_LIMIT, ge=1, le=stats_repo.DEFAULT_HISTORY_LIMIT),
    player: PlayerProfile = Depends(require_player),
) -> MatchesResponse:
    if getattr(player, "is_guest", False):
        return MatchesResponse(matches=[], guest=True)
    async with request.app.state.db_pool.acquire() as conn:
        rows = await stats_repo.list_recent_matches(conn, player.player_id, limit)
    return MatchesResponse(
        matches=[
            MatchEntry(
                match_id=str(r.match_id),
                date=_date(r.date),
                placement=r.placement,
                wpm=r.wpm,
                accuracy=r.accuracy,
                player_count=r.player_count,
                coins_granted=r.coins_granted,
                result=r.result,
                mode=r.mode,
                ai_difficulty=r.ai_difficulty,
            )
            for r in rows
        ]
    )
