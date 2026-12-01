"""POST /api/register (Req 1.1-1.3, 1.10, 35.6)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict

from app.api.errors import ApiError
from app.api.rate_limits import REGISTRATION, AddressRateLimiter
from app.deps import (
    extract_bearer,
    get_auth_service,
    get_game_config,
    get_limiter,
    network_address,
)
from app.services.auth_service import AuthService, InvalidUsername, UsernameTaken

router = APIRouter()


class RegisterBody(BaseModel):
    model_config = ConfigDict(extra="ignore")
    username: str


def profile_body(profile: Any) -> dict[str, Any]:
    return {
        "player_id": str(profile.player_id),
        "username": profile.username,
        "coin_balance": profile.coin_balance,
        "inventory": dict(profile.inventory),
    }


@router.post("/api/register")
async def register(
    body: RegisterBody,
    request: Request,
    auth: AuthService = Depends(get_auth_service),
    limiter: AddressRateLimiter = Depends(get_limiter),
    cfg=Depends(get_game_config),
) -> JSONResponse:
    # Registration is unauthenticated (Req 35.7) but rate limited per address.
    if not limiter.hit(
        REGISTRATION,
        network_address(request),
        cfg["registration_window_seconds"],
        cfg["registration_limit"],
    ):
        raise ApiError(429, "rate_limited", "Too many registration attempts. Try again later.")
    # A token proving ownership of an existing Username travels in the
    # Authorization header, never in the body (Req 1.3, 35.4).
    try:
        result = await auth.register(body.username, extract_bearer(request))
    except InvalidUsername as exc:
        raise ApiError(400, "invalid_username", exc.rule) from exc
    except UsernameTaken as exc:
        raise ApiError(409, "username_taken", "That username is already taken.") from exc
    content = profile_body(result.profile)
    if result.player_token is not None:
        content["player_token"] = result.player_token  # only on creation (Req 1.10)
        return JSONResponse(status_code=201, content=content)
    return JSONResponse(status_code=200, content=content)
