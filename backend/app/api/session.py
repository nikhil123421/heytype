"""GET /api/me (Req 1.4, 1.5, 35.1)."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api.registration import profile_body
from app.deps import get_auth_service, require_player
from app.repositories.players_repo import PlayerProfile

router = APIRouter()


@router.get("/api/me")
async def me(
    player: PlayerProfile = Depends(require_player), auth=Depends(get_auth_service)
) -> dict:
    return profile_body(player, await auth.account_of(player))
