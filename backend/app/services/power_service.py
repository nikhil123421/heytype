"""Power service: activation inside the Room worker (Req 15, 16, 17, 29, 40.7).

Every activation is a ``ACTIVATE_POWER`` Room event, so activations are
processed one at a time in dequeue order together with keystrokes.

Design notes
------------
* Charge persistence (Req 15.8) requires the DB deduction to be committed
  BEFORE the Effect is broadcast, so the worker awaits the DB. The awaits are
  bounded: at most one read (only when every earlier check passed) and one
  single-statement guarded UPDATE (``charges >= 1``). The guard also protects
  against a concurrent deduction from another Room (NO_CHARGE).
* Effects live in ``MatchPlayerState.active_effects`` of the TARGET. The domain
  already clears them when the target goes DNF (``mark_dnf``) and for everyone
  at ``close_timed_match``; a Caster going DNF,
  leaving or disconnecting never touches them (Req 17.5, 17.8, 17.11). When the
  Room returns to LOBBY the Match pointer is dropped, so no Effect remains
  (Req 17.9); ``clear_room_effects`` is available for explicit use.
* No refunds ever (Req 29.2): nothing here adds a charge back.
* The expiry sweep that broadcasts ``effect_expired`` belongs to task 10.9;
  ``expire_due_effects`` is the helper it calls.
* The Caster is always the ``player_id`` passed by the caller (the bound
  channel identity); payload fields never name a Caster (Req 16.10).
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass, replace
from typing import Any, Callable, Mapping, Optional
from uuid import UUID

from app.config import GameConfig
from app.domain import power_engine
from app.domain.errors import ActivationRejectionReason as R
from app.domain.power_engine import (
    ActivationRequest,
    CasterStatusView,
    Effect,
    MatchStatusView,
    TargetView,
)
from app.domain.rate_limit import FixedWindowCounterState, try_increment
from app.domain.room import Room
from app.realtime import broadcast
from app.repositories import inventory_repo
from app.repositories.db import run_in_transaction
from app.services.match_service import EventContext, MatchService, RoomEvent

logger = logging.getLogger("hextype.power")

ACTIVATE_POWER = "ACTIVATE_POWER"

# Rejections issued before check (c): the request id is not recorded for them.
_PRE_C = frozenset({R.NOT_MEMBER, R.WRONG_MATCH, R.MATCH_CLOSED, R.DUPLICATE_REQUEST})


@dataclass(frozen=True)
class ActivationCall:
    player_id: str  # Caster: bound channel identity (Req 16.10)
    request: ActivationRequest


def _default_epoch_ms(t: float) -> int:
    return int((time.time() + (t - time.monotonic())) * 1000)


# ------------------------------------------------------------------ helpers


def expire_due_effects(room: Room, now: float) -> list[Effect]:
    """Remove Effects with ``expiry <= now`` and return them (Req 17.1).

    Only expired Effects are removed. Each affected target's Armed_Character
    is re-synchronised against its remaining Effects (Req 19.10, 22.12).
    """
    removed: list[Effect] = []
    match = room.current_match
    if match is None:
        return removed
    for p in match.players.values():
        gone = [e for e in p.active_effects if e.expiry <= now]
        if not gone:
            continue
        p.active_effects[:] = [e for e in p.active_effects if e.expiry > now]
        removed.extend(gone)
        fx = power_engine.input_effects_view(p.active_effects, now)
        p.typing = power_engine.sync_effect_transitions(
            p.typing, fx.double_tap_active, fx.phantom_fingers_active
        )
    return removed


def clear_room_effects(room: Room) -> list[Effect]:
    """Remove every Effect of the Current_Match (Req 17.5, 17.9)."""
    removed: list[Effect] = []
    if room.current_match is not None:
        for p in room.current_match.players.values():
            removed.extend(p.active_effects)
            p.active_effects.clear()
    return removed


# ------------------------------------------------------------------ service


class PowerService:
    def __init__(
        self,
        match_service: MatchService,
        pool: Any,
        config: GameConfig,
        inventory: Any = inventory_repo,
        to_epoch_ms: Callable[[float], int] = _default_epoch_ms,
    ) -> None:
        self._ms = match_service
        self._pool = pool
        self._config = config
        self._inv = inventory
        self._to_ms = to_epoch_ms
        self._rate: dict[str, FixedWindowCounterState] = {}
        match_service.register_handler(ACTIVATE_POWER, self._handle)

    # -------------------------------------------------------------- public

    async def activate(
        self, room_code: str, player_id: str, request: ActivationRequest
    ) -> dict[str, Any]:
        """Queue an activation by the bound channel's Player and await the result."""
        return await self._ms.submit(room_code, ACTIVATE_POWER, ActivationCall(player_id, request))

    async def activate_from_payload(
        self, room_code: str, player_id: str, data: Mapping[str, Any]
    ) -> dict[str, Any]:
        """Like ``activate`` for a raw client payload; any caster field is ignored."""
        request = ActivationRequest(
            match_id=str(data.get("match_id", "")),
            activation_request_id=str(data.get("activation_request_id", "")),
            power=str(data.get("power", "")),
            target_player_id=str(data.get("target_player_id", "")),
        )
        return await self.activate(room_code, player_id, request)

    def forget_player(self, player_id: str) -> None:
        self._rate.pop(player_id, None)

    # ------------------------------------------------------------- internal

    def _rate_ok(self, player_id: str, now: float) -> bool:
        state = self._rate.get(player_id) or FixedWindowCounterState(window_start=now)
        ok, state = try_increment(
            state,
            now,
            self._config["activation_window_seconds"],
            self._config["activation_limit"],
        )
        self._rate[player_id] = state
        return ok

    async def _read_charges(self, caster: str, power: str) -> int:
        async with self._pool.acquire() as conn:
            return await self._inv.get_charges(conn, UUID(caster), power)

    async def _deduct(self, caster: str, power: str) -> Optional[int]:
        async def op(conn: Any) -> Optional[int]:
            return await self._inv.deduct_one_charge(conn, UUID(caster), power)

        return await run_in_transaction(self._pool, op)

    async def _handle(self, ctx: EventContext, event: RoomEvent) -> dict[str, Any]:
        call: ActivationCall = event.payload
        room, now = ctx.room, ctx.now
        req, caster = call.request, call.player_id
        await ctx.service.enforce_deadline(ctx)  # Req 43.5: close first, then MATCH_CLOSED
        match = room.current_match
        cls = room.classify_match_id(req.match_id)
        caster_mp = match.players.get(caster) if match is not None else None
        target_mp = match.players.get(req.target_player_id) if match is not None else None
        target_member = room.members.get(req.target_player_id)
        is_member = caster in room.members
        seen = caster_mp.seen_activation_request_ids if caster_mp is not None else {}

        match_view = MatchStatusView(
            is_current_match=cls == "CURRENT",
            is_closed_match=cls == "CLOSED",
            match_state=match.state.value if match is not None else "LOBBY",
        )
        caster_status = CasterStatusView(
            finished=caster_mp is not None and caster_mp.status == "FINISHED",
            dnf=caster_mp is not None and caster_mp.status == "DNF",
        )
        target_view = TargetView(
            exists_in_room=target_mp is not None,
            is_self=req.target_player_id == caster,
            finished=target_mp is not None and target_mp.status == "FINISHED",
            dnf=target_mp is not None and target_mp.status == "DNF",
            left=target_mp is not None and target_member is None,
            disconnected=target_member is not None and target_member.sid is None,
        )
        # Req 40.7: counted at check (d); never for non-members or replays.
        rate_ok = True
        if is_member and req.activation_request_id not in seen:
            rate_ok = self._rate_ok(caster, now)
        cooldown_ok = power_engine.cooldown_ready(
            caster_mp.last_power_activation_at if caster_mp is not None else None,
            now,
            self._config["power_cooldown_seconds"],
        )
        already = target_mp is not None and power_engine.has_active_effect(
            target_mp.active_effects, req.target_player_id, req.power, now
        )

        def validate(charges: int) -> Optional[R]:
            return power_engine.validate_activation(
                req, is_member, match_view, frozenset(seen), rate_ok,
                caster_status, target_view, cooldown_ok, charges, already,
            )

        try:
            # Optimistic pass: the DB is read only if checks (a)-(i) all passed.
            reason = validate(1)
            if reason is None or reason is R.ALREADY_ACTIVE:
                reason = validate(await self._read_charges(caster, req.power))
        except Exception:
            logger.exception("activation charge read failed")
            return {"ok": False, "error": "internal_error"}

        if reason is not None:
            return self._reject(reason, req, caster_mp, seen)

        try:
            remaining = await self._deduct(caster, req.power)  # committed before broadcast
        except Exception:
            logger.exception("activation charge deduction failed")
            return {"ok": False, "error": "internal_error"}  # no effect, no cooldown
        if remaining is None:  # another Room/request took the last charge (Req 15.5)
            return self._reject(R.NO_CHARGE, req, caster_mp, seen)

        assert caster_mp is not None and target_mp is not None
        effect = Effect(
            req.power, caster, req.target_player_id, now,
            now + self._config.power_durations[req.power],
        )
        target_mp.active_effects.append(effect)
        fx = power_engine.input_effects_view(target_mp.active_effects, now)
        target_mp.typing = power_engine.sync_effect_transitions(
            target_mp.typing, fx.double_tap_active, fx.phantom_fingers_active
        )
        caster_mp.last_power_activation_at = now
        payload: dict[str, Any] = {
            "ok": True,
            "power": effect.power,
            "target_player_id": effect.target_id,
            "start_time": self._to_ms(effect.start),
            "expiry_time": self._to_ms(effect.expiry),
            "charges": remaining,
        }
        seen[req.activation_request_id] = payload  # Req 15.11
        logger.info(
            "power_activation room=%s match=%s caster=%s target=%s power=%s",
            room.room_code, req.match_id, caster, req.target_player_id, req.power,
        )
        await ctx.service._emit(
            room.room_code, "effect_started", broadcast.effect_event_view(effect, self._to_ms)
        )
        return payload

    def _reject(
        self, reason: R, req: ActivationRequest, caster_mp: Any, seen: dict[str, Any]
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"ok": False, "reason": reason.value}
        if reason is R.DUPLICATE_REQUEST:
            payload["original"] = seen.get(req.activation_request_id)
        elif reason not in _PRE_C and caster_mp is not None:
            seen[req.activation_request_id] = payload  # Req 15.11
        return payload
