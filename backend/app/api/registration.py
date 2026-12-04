"""Account creation: guest (in memory) and Google (saved). Req 1.1-1.3, 1.10, 35.6.

* ``POST /api/auth/guest`` {username}      -> in-memory guest, nothing written to the DB.
* ``POST /api/register``                    -> alias of the guest route (no DB rows any more).
* ``POST /api/auth/guest/end``              -> best-effort deletion of the caller's guest.
* ``POST /api/auth/google`` {access_token, username?} -> Supabase sign-in, saved account.
"""

from __future__ import annotations

from typing import Any, Optional

import asyncpg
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
from app.services.supabase_auth import InvalidGoogleToken

router = APIRouter()


class RegisterBody(BaseModel):
    model_config = ConfigDict(extra="ignore")
    username: str


class GoogleBody(BaseModel):
    model_config = ConfigDict(extra="ignore")
    access_token: str
    username: Optional[str] = None


def profile_body(profile: Any, account: Optional[str] = None) -> dict[str, Any]:
    return {
        "player_id": str(profile.player_id),
        "username": profile.username,
        "coin_balance": profile.coin_balance,
        "inventory": dict(profile.inventory),
        "account": account or getattr(profile, "account", "legacy"),
    }


def _limit(request: Request, limiter: AddressRateLimiter, cfg: Any) -> None:
    if not limiter.hit(
        REGISTRATION,
        network_address(request),
        cfg["registration_window_seconds"],
        cfg["registration_limit"],
    ):
        raise ApiError(429, "rate_limited", "Too many registration attempts. Try again later.")


async def _create_guest(body: RegisterBody, auth: AuthService) -> JSONResponse:
    try:
        guest, token = await auth.create_guest(body.username)
    except InvalidUsername as exc:
        raise ApiError(400, "invalid_username", exc.rule) from exc
    except UsernameTaken as exc:
        raise ApiError(409, "username_taken", "That username is already taken.") from exc
    content = profile_body(guest, "guest")
    content["player_token"] = token
    return JSONResponse(status_code=201, content=content)


@router.post("/api/auth/guest")
async def create_guest(
    body: RegisterBody,
    request: Request,
    auth: AuthService = Depends(get_auth_service),
    limiter: AddressRateLimiter = Depends(get_limiter),
    cfg=Depends(get_game_config),
) -> JSONResponse:
    _limit(request, limiter, cfg)
    return await _create_guest(body, auth)


@router.post("/api/register")
async def register(
    body: RegisterBody,
    request: Request,
    auth: AuthService = Depends(get_auth_service),
    limiter: AddressRateLimiter = Depends(get_limiter),
    cfg=Depends(get_game_config),
) -> JSONResponse:
    """Deprecated alias of ``POST /api/auth/guest``: no database row is created."""
    _limit(request, limiter, cfg)
    return await _create_guest(body, auth)


@router.post("/api/auth/guest/end")
async def end_guest(request: Request, auth: AuthService = Depends(get_auth_service)) -> dict:
    token = extract_bearer(request)
    if token:
        auth.end_guest(token)
    return {"ok": True}


@router.post("/api/auth/google")
async def google_login(
    body: GoogleBody,
    request: Request,
    auth: AuthService = Depends(get_auth_service),
    limiter: AddressRateLimiter = Depends(get_limiter),
    cfg=Depends(get_game_config),
) -> JSONResponse:
    _limit(request, limiter, cfg)
    if not auth.google_enabled:
        raise ApiError(503, "unavailable", "Google sign-in is not configured.")
    try:
        profile, token = await auth.google_login(body.access_token, body.username)
    except InvalidGoogleToken as exc:
        raise ApiError(401, "invalid_google_token", "Google sign-in failed. Try again.") from exc
    except InvalidUsername as exc:
        raise ApiError(400, "invalid_username", exc.rule) from exc
    except UsernameTaken as exc:
        raise ApiError(409, "username_taken", "That username is already taken.") from exc
    except asyncpg.UndefinedColumnError as exc:  # migration 0009 not applied yet
        raise ApiError(503, "unavailable", "Google sign-in is not available yet.") from exc
    if profile is None:
        return JSONResponse(status_code=200, content={"needs_username": True})
    content = profile_body(profile, "google")
    content["player_token"] = token
    return JSONResponse(status_code=200, content=content)
