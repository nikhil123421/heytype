"""Socket.IO ``purchase`` handler (task 11.5). HTTP ``/api/purchases`` stays canonical.

Delegates to ``economy_service.purchase``, which enforces the purchase rate
limit (Req 28.13), rejection during COUNTDOWN/RACING (28.12), the atomic
transaction and idempotency (28.2). The Player comes from the channel binding
only. Req 28.2, 28.11, 28.13.

Wiring (12.3): ``register_shop_handlers(realtime_server, deps)`` where ``deps``
exposes ``economy_service``.
"""

from __future__ import annotations

import logging
from typing import Any

from app.realtime.server import ERR_INTERNAL, HandlerContext, RealtimeServer, err, ok
from app.schemas.shop_schemas import PurchaseRequest
from app.services.economy_service import EconomyError

logger = logging.getLogger("hextype.realtime.shop")

# Static, player-safe copy per error code. Never includes client values.
_MESSAGES: dict[str, str] = {
    "rate_limited": "Too many purchase requests. Wait a moment and try again.",
    "in_match": "Purchases are not allowed during a match.",
    "invalid_purchase_id": "Invalid purchase id.",
    "invalid_purchase_request": "Invalid power or quantity.",
    "insufficient_balance": "Not enough coins.",
    "inventory_cap_exceeded": "That would exceed the inventory limit.",
    "purchase_id_conflict": "Purchase id conflict.",
    "player_not_found": "Player not found.",
}


def register_shop_handlers(realtime: RealtimeServer, deps: Any) -> None:
    @realtime.on("purchase", PurchaseRequest)
    async def purchase(ctx: HandlerContext, payload: PurchaseRequest) -> dict[str, Any]:
        from uuid import UUID

        from app.services.guest_store import is_guest_id

        try:
            outcome = await deps.economy_service.purchase(
                ctx.player_id if is_guest_id(ctx.player_id) else UUID(ctx.player_id),
                payload.purchase_id, payload.power, payload.quantity
            )
        except EconomyError as exc:
            message = _MESSAGES.get(exc.code)
            if message is None:
                logger.error("unmapped economy error code %s", exc.code)
                return err(ERR_INTERNAL, "Something went wrong.")
            return err(exc.code, message)
        except Exception:
            logger.exception("purchase failed")
            return err(ERR_INTERNAL, "Something went wrong.")
        return ok(
            coin_balance=outcome.coin_balance,
            inventory=outcome.inventory,
            replayed=outcome.replayed,
        )
