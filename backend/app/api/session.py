"""GET /api/me (Req 1.4, 1.5, 35.1)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict

from app.api.registration import profile_body
from app.api.errors import ApiError
from app.deps import get_auth_service, require_player
from app.repositories.players_repo import PlayerProfile
from app.services.auth_service import InvalidUsername, UsernameTaken

router = APIRouter()


class RenameBody(BaseModel):
    model_config = ConfigDict(extra="ignore")
    username: str


@router.get("/api/me")
async def me(
    player: PlayerProfile = Depends(require_player), auth=Depends(get_auth_service)
) -> dict:
    return profile_body(player, await auth.account_of(player))


@router.patch("/api/me/username")
async def rename_me(
    body: RenameBody,
    request: Request,
    player: PlayerProfile = Depends(require_player),
    auth=Depends(get_auth_service),
) -> dict:
    try:
        profile = await auth.rename(player, body.username)
    except InvalidUsername as exc:
        raise ApiError(400, "invalid_username", exc.rule) from exc
    except UsernameTaken as exc:
        raise ApiError(409, "username_taken", "That username is already taken.") from exc
    pid = str(profile.player_id)
    lifecycle = getattr(request.app.state, "lifecycle", None)
    if lifecycle is not None:
        lifecycle.update_username(pid, profile.username)
    rooms = getattr(request.app.state, "room_service", None)
    if rooms is not None:
        await rooms.rename_member(pid, profile.username)
    return profile_body(profile, await auth.account_of(profile))
