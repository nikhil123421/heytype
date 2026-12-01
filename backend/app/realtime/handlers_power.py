"""Socket.IO power handlers (task 11.4; Req 15.1, 15.4, 16.10, 17.1, 40.7).

Client -> server: ``activate_power``.
Server -> client (no handler here, emitted through the services' notifier):
``effect_started`` (PowerService, after the charge deduction commits),
``effect_expired`` (BackgroundJobs expiry sweep and MatchService early
termination). Payload for both is ``broadcast.effect_event_view``:
``{power, caster_id, target_id, start_time, expiry_time}``.

The Caster is always the Player bound to the channel; the payload has no
Caster field and any extra field is ignored (Req 16.10). The ack is the
PowerService outcome: ``{"ok": true, power, target_player_id, start_time,
expiry_time, charges}`` or ``{"ok": false, "reason": <Activation_Rejection_Reason>}``
(DUPLICATE_REQUEST also carries ``original``). The activation rate limit
(10 per 5 s, Req 40.7) is enforced inside PowerService.

Wiring (task 12.3): ``register_power_handlers(realtime, deps)`` where ``deps``
has ``power_service`` and ``registry`` (the shared ``RoomRegistry``).
"""

from __future__ import annotations

from typing import Any

from app.domain.errors import ActivationRejectionReason
from app.domain.power_engine import ActivationRequest
from app.realtime.server import HandlerContext, RealtimeServer
from app.schemas.power_schemas import ActivatePowerPayload

EVENT_ACTIVATE_POWER = "activate_power"
EVENT_EFFECT_STARTED = "effect_started"
EVENT_EFFECT_EXPIRED = "effect_expired"


def register_power_handlers(realtime: RealtimeServer, deps: Any) -> None:
    @realtime.on(EVENT_ACTIVATE_POWER, ActivatePowerPayload)
    async def activate_power(ctx: HandlerContext, payload: ActivatePowerPayload) -> Any:
        room_code = deps.registry.room_code_of(ctx.player_id)
        if room_code is None:
            return {"ok": False, "reason": ActivationRejectionReason.NOT_MEMBER.value}
        request = ActivationRequest(
            match_id=payload.match_id,
            activation_request_id=payload.activation_request_id,
            power=payload.power,
            target_player_id=payload.target_player_id,
        )
        return await deps.power_service.activate(room_code, ctx.player_id, request)
