"""HTTP dependencies: Network_Address, auth service access, ``require_player``.

Req 35.7: every HTTP route is protected (uses ``require_player``) except
registration and the operational endpoints GET /health and GET /ready
(Req 38). The operational endpoints are added by a later task and must be
registered WITHOUT this dependency.
"""

from __future__ import annotations

from typing import Callable

from fastapi import Request

from app.api.errors import ApiError
from app.api.rate_limits import INVALID_TOKEN, AddressRateLimiter
from app.services.auth_service import AuthService, InvalidToken
from app.repositories.players_repo import PlayerProfile

_BEARER = "bearer"


def resolve_network_address(
    get_header: "Callable[[str], str | None]", peer: str | None, trusted_header: str | None
) -> str:
    """Shared Network_Address rule for HTTP and Socket.IO (see ``network_address``)."""
    if trusted_header:
        value = get_header(trusted_header) or ""
        parts = [p.strip() for p in value.split(",") if p.strip()]
        if parts:
            return parts[-1]
    return peer or "unknown"


def network_address(request: Request) -> str:
    """Client address as seen by the Game_Server (glossary Network_Address).

    Uses the socket peer address unless ``TRUSTED_FORWARDED_HEADER`` is
    configured, in which case ONLY that header is read and no other
    forwarding header is consulted. For a comma-separated list the RIGHTMOST
    entry is used: it is the one appended by the trusted proxy, whereas
    earlier entries can be supplied by the client. Falls back to the peer
    address when the header is absent or empty.
    """
    settings = getattr(request.app.state, "settings", None)
    header = settings.trusted_forwarded_header if settings is not None else None
    return resolve_network_address(
        request.headers.get, request.client.host if request.client else None, header
    )


def get_auth_service(request: Request) -> AuthService:
    """The auth service, or 503 when the server runs without a database."""
    auth = getattr(request.app.state, "auth_service", None)
    if auth is None:
        raise ApiError(503, "unavailable", "The service is temporarily unavailable.")
    return auth


def get_limiter(request: Request) -> AddressRateLimiter:
    return request.app.state.address_limiter


def get_game_config(request: Request):
    return request.app.state.game_config


def extract_bearer(request: Request) -> str | None:
    """Token from the Authorization header only, never URL or query (Req 35.4)."""
    value = request.headers.get("authorization")
    if not value:
        return None
    scheme, _, token = value.partition(" ")
    token = token.strip()
    if scheme.lower() != _BEARER or not token:
        return None
    return token


async def require_player(request: Request) -> PlayerProfile:
    """Authenticate the caller or raise 401 (429 when the invalid-token limit is hit)."""
    token = extract_bearer(request)
    if token is None:
        raise ApiError(401, "unauthorized", "A valid player token is required.")
    auth = get_auth_service(request)
    try:
        profile = await auth.authenticate(token)
    except InvalidToken:
        cfg = get_game_config(request)
        allowed = get_limiter(request).hit(
            INVALID_TOKEN,
            network_address(request),
            cfg["invalid_token_window_seconds"],
            cfg["invalid_token_limit"],
        )
        if not allowed:
            raise ApiError(429, "rate_limited", "Too many invalid tokens. Try again later.")
        raise ApiError(401, "unauthorized", "A valid player token is required.")
    request.state.player = profile
    return profile
