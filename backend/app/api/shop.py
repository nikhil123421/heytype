"""Shop, inventory and purchase routes (Req 27.4, 27.5, 28.1-28.3, 28.12, 29.3, 40.6).

NOTE for task 12.3: register ``app.api.shop.router`` in ``main.py`` and set
``app.state.economy_service`` to the ``EconomyService`` instance.

Status mapping for ``POST /api/purchases`` (design HTTP API table, plus the
codes the design leaves open, marked *):
  400 invalid_purchase_id, invalid_purchase_request, validation_error
  401 unauthorized, player_not_found*
  402 insufficient_balance
  409 purchase_id_conflict, inventory_cap_exceeded*
  423 in_match
  429 rate_limited
Any other code becomes a generic 500 without internal detail.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request

from app.api.errors import ApiError
from app.deps import require_player
from app.repositories.players_repo import PlayerProfile
from app.schemas.shop_schemas import PurchaseRequest
from app.services.economy_service import EconomyError

router = APIRouter()

_STATUS: dict[str, tuple[int, str]] = {
    "invalid_purchase_id": (400, "The purchase id is invalid. Try again."),
    "invalid_purchase_request": (400, "Unknown power or quantity must be 1 to 10."),
    "insufficient_balance": (402, "Not enough coins for this purchase."),
    "purchase_id_conflict": (409, "This purchase id was already used for a different purchase."),
    "inventory_cap_exceeded": (409, "This purchase would exceed the inventory limit."),
    "in_match": (423, "Purchases are not allowed during a match."),
    "rate_limited": (429, "Too many purchase requests. Slow down."),
    "player_not_found": (401, "A valid player token is required."),
}


def _economy(request: Request) -> Any:
    return request.app.state.economy_service


@router.get("/api/shop")
async def get_shop(request: Request, player: PlayerProfile = Depends(require_player)) -> dict:
    try:
        view = await _economy(request).get_shop(player.player_id)
    except EconomyError as exc:
        raise _map(exc) from exc
    return {
        "prices": {i.power: i.price for i in view.items},
        "durations": {i.power: i.duration_seconds for i in view.items},
        "items": [
            {
                "power": i.power,
                "description": i.description,
                "duration_seconds": i.duration_seconds,
                "price": i.price,
                "category": i.category,
                "name": i.name,
                "target": i.target,
            }
            for i in view.items
        ],
        "coin_balance": view.coin_balance,
        "inventory": view.inventory,
    }


@router.get("/api/inventory")
async def get_inventory(
    request: Request, player: PlayerProfile = Depends(require_player)
) -> dict:
    try:
        view = await _economy(request).get_shop(player.player_id)
    except EconomyError as exc:
        raise _map(exc) from exc
    return {"inventory": view.inventory}


@router.post("/api/purchases")
async def purchase(
    body: PurchaseRequest,
    request: Request,
    player: PlayerProfile = Depends(require_player),
) -> dict:
    try:
        out = await _economy(request).purchase(
            player.player_id, body.purchase_id, body.power, body.quantity
        )
    except EconomyError as exc:
        raise _map(exc) from exc
    return {
        "coin_balance": out.coin_balance,
        "inventory": out.inventory,
        "replayed": out.replayed,
        "capped": False,
    }


def _map(exc: EconomyError) -> ApiError:
    status, message = _STATUS.get(exc.code, (500, "Something went wrong."))
    code = exc.code if exc.code in _STATUS else "internal_error"
    return ApiError(status, code, message)
