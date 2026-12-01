"""Operational endpoints GET /health and GET /ready (Req 38).

Unauthenticated (no ``require_player``), fixed bodies, nothing else exposed
(38.5). Other methods get 405 from the router (uniform generic body, 38.6).
Both are limited per Network_Address (38.7, default 60 per 60 s).
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.api.errors import ApiError
from app.deps import get_game_config, get_limiter, network_address
from app.repositories import db

router = APIRouter()

OPS = "ops_endpoint"


def _limit(request: Request) -> None:
    cfg = get_game_config(request)
    if not get_limiter(request).hit(
        OPS,
        network_address(request),
        cfg["ops_endpoint_window_seconds"],
        cfg["ops_endpoint_limit"],
    ):
        raise ApiError(429, "rate_limited", "Too many requests. Try again later.")


@router.head("/health", include_in_schema=False)
@router.get("/health")
async def health(request: Request) -> JSONResponse:
    _limit(request)
    return JSONResponse({"status": "ok"})


@router.head("/ready", include_in_schema=False)
@router.get("/ready")
async def ready(request: Request) -> JSONResponse:
    _limit(request)
    state = request.app.state
    pool = getattr(state, "db_pool", None)
    if getattr(state, "ready", False) and pool is not None and await db.check_ready(pool, 2.0):
        return JSONResponse({"status": "ready"})
    if not getattr(state, "ready", False):
        logging.getLogger("hextype.health").error(
            "not ready: %s", getattr(state, "not_ready_reason", "startup incomplete")
        )
    return JSONResponse({"status": "not_ready"}, status_code=503)
