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
from typing import Any, Callable, Collection, Mapping, Optional
from uuid import UUID

from app.config import SELF_POWERS, GameConfig
from app.domain import power_engine
from app.domain.ai import is_bot_id
from app.services.guest_store import is_guest_id
from app.domain.errors import ActivationRejectionReason as R
from app.domain.power_engine import (
    Ward,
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
BOT_CHARGES = 99  # reported charge count for a bot (never decremented)

# Rejections issued before check (c): the request id is not recorded for them.
_PRE_C = frozenset({R.NOT_MEMBER, R.WRONG_MATCH, R.MATCH_CLOSED, R.DUPLICATE_REQUEST})


@dataclass(frozen=True)
class ActivationCall:
    player_id: str  # Caster: bound channel identity (Req 16.10)
    request: ActivationRequest


def _default_epoch_ms(t: float) -> int:
    return int((time.time() + (t - time.monotonic())) * 1000)


# ------------------------------------------------------------------ helpers


def _match_loadout(room: Room, player_id: str) -> Collection[str]:
    """Default Loadout_Snapshot source: ``Match.loadout_snapshots`` (Req 45.9).

    A Player without a snapshot has an empty one, so every Power is NOT_IN_LOADOUT.
    """
    match = room.current_match
    return match.loadout_snapshots.get(player_id, ()) if match is not None else ()


def expire_due_wards(room: Room, now: float) -> list[Ward]:
    """Remove Wards with ``expiry <= now`` and return them (Req 45.23, 45.33)."""
    ended: list[Ward] = []
    match = room.current_match
    if match is None:
        return ended
    for p in match.players.values():
        if p.ward is not None and p.ward.expiry <= now:
            ended.append(p.ward)
            p.ward = None
    return ended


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
        if p.ward is not None and (p.ward.consumed or p.ward.expiry <= now):
            p.ward = None  # a Ward ends silently at its expiry (Req 45.23)
        gone = [e for e in p.active_effects if e.expiry <= now]
        if not gone:
            continue
        p.active_effects[:] = [e for e in p.active_effects if e.expiry > now]
        removed.extend(gone)
        if any(e.power == power_engine.SUDDEN_SHIFT for e in gone):  # Req 45.30
            p.shifted_positions = power_engine.shifted_after_end(
                p.shifted_positions, len(p.typing.typed_buffer)
            )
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
            p.ward = None
            p.shifted_positions = frozenset()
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
        loadout_lookup: Optional[Callable[[Room, str], Optional[Collection[str]]]] = None,
        guests: Any = None,
    ) -> None:
        self._guests = guests  # GuestStore: in-memory inventory of guest players
        self._ms = match_service
        self._pool = pool
        self._config = config
        self._inv = inventory
        self._to_ms = to_epoch_ms
        # Injectable Loadout_Snapshot source (default: ``Match.loadout_snapshots``).
        self._loadout_lookup = loadout_lookup or _match_loadout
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
            target_player_id=(
                str(data["target_player_id"]) if data.get("target_player_id") is not None else None
            ),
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
        if is_bot_id(caster):  # a bot has unlimited charges and no inventory row
            return BOT_CHARGES
        if is_guest_id(caster):
            return self._guests.charges(caster, power) if self._guests is not None else 0
        async with self._pool.acquire() as conn:
            return await self._inv.get_charges(conn, UUID(caster), power)

    async def _deduct(self, caster: str, power: str) -> Optional[int]:
        if is_bot_id(caster):  # no deduction, no database access for a bot
            return BOT_CHARGES
        if is_guest_id(caster):  # in-memory inventory, no database access
            return self._guests.deduct_one_charge(caster, power) if self._guests is not None else None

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
        is_self_power = req.power in SELF_POWERS
        target_id = power_engine.effective_target(req, caster)  # Req 45.13
        target_mp = match.players.get(target_id) if match is not None and target_id else None
        target_member = room.members.get(target_id) if target_id else None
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
            is_self=target_id == caster,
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
        all_effects: list[Effect] = []
        wards = []
        if match is not None:
            for mp in match.players.values():
                all_effects.extend(mp.active_effects)
                if mp.ward is not None:
                    wards.append(mp.ward)
        subject = caster if is_self_power else target_id
        already = subject is not None and power_engine.already_active(
            all_effects, wards, req.power, subject, now
        )
        loadout = self._loadout_lookup(room, caster)
        if loadout is None:  # an injected lookup may decline: no snapshot, nothing allowed
            loadout = ()
        has_curse = power_engine.has_active_curse(all_effects, caster, now)

        if req.power in power_engine.JUMPSCARE_POWERS:
            if caster_mp is not None and caster_mp.jumpscare_used:
                return self._reject(R.COOLDOWN, req, caster_mp, seen)
            if target_mp is not None:
                if any(
                    e.power in power_engine.JUMPSCARE_POWERS and power_engine.effect_active(e, now)
                    for e in target_mp.active_effects
                ):
                    return self._reject(R.ALREADY_ACTIVE, req, caster_mp, seen)
                if (
                    target_mp.last_jumpscare_at is not None
                    and (now - target_mp.last_jumpscare_at) < power_engine.JUMPSCARE_GAP_SECONDS
                ):
                    return self._reject(R.COOLDOWN, req, caster_mp, seen)

        def validate(charges: int) -> Optional[R]:
            return power_engine.validate_activation(
                req, is_member, match_view, frozenset(seen), rate_ok,
                caster_status, target_view, cooldown_ok, charges, already,
                loadout=loadout, caster_has_active_curse=has_curse,
            )

        try:
            # Optimistic pass: the DB is read only if checks (a)-(h) all passed. (k) and (l)
            # come after (j), so they are re-evaluated with the real charge count.
            reason = validate(1)
            if reason is None or reason in (R.ALREADY_ACTIVE, R.NO_ACTIVE_CURSE):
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

        assert match is not None and caster_mp is not None and target_mp is not None
        match.activation_count += 1
        result = power_engine.resolve_activation(
            req, caster, now, remaining, all_effects, wards,
            self._config.power_durations,
            match_seed=match.match_seed,
            text_stream=match.passage_text,
            target_cursor=len(target_mp.typing.typed_buffer),
            activation_order=match.activation_count,
        )
        caster_mp.last_power_activation_at = now  # also for a Ward-blocked activation
        if req.power in power_engine.JUMPSCARE_POWERS and not result.blocked:
            caster_mp.jumpscare_used = True
            target_mp.last_jumpscare_at = now
        payload: dict[str, Any] = {"ok": True, "power": req.power, "charges": remaining}
        if not is_self_power:  # a Self_Power ack omits the target (Req 45.13)
            payload["target_player_id"] = result.target_id
        emits: list[tuple[str, dict[str, Any], Optional[list[str]]]] = []

        if result.blocked:  # Req 45.34: Ward consumed, no Effect, both notified
            target_mp.ward = None
            payload["blocked"] = True
            blocked = {"power": req.power, "caster_id": caster, "target_id": result.target_id,
                       "reason": "blocked"}
            emits.append(("power_blocked", blocked, [caster, result.target_id]))
        elif req.power == power_engine.EXORCISM:  # Req 45.22, 45.26
            cleansed = result.cleansed
            remaining_fx, _ = power_engine.cleanse_curses(caster_mp.active_effects, caster, now)
            caster_mp.active_effects[:] = remaining_fx  # Ward and ADRENALINE_RUSH stay
            if any(e.power == power_engine.SUDDEN_SHIFT for e in cleansed):  # Req 45.30
                caster_mp.shifted_positions = power_engine.shifted_after_end(
                    caster_mp.shifted_positions, len(caster_mp.typing.typed_buffer)
                )
            self._resync_typing(caster_mp, now)
            payload["start_time"] = payload["expiry_time"] = self._to_ms(now)
            payload["cleansed"] = len(cleansed)
            for e in cleansed:
                view = broadcast.effect_event_view(e, self._to_ms)
                emits.append(("effect_expired", {**view, "reason": "cleansed"}, None))
        elif result.ward is not None:  # IRON_WILL: a Ward, not an Effect (Req 45.23)
            caster_mp.ward = result.ward
            payload["start_time"] = self._to_ms(result.ward.start)
            payload["expiry_time"] = self._to_ms(result.ward.expiry)
            emits.append(("ward_started", {
                "power": req.power, "caster_id": caster,
                "start_time": payload["start_time"], "expiry_time": payload["expiry_time"],
            }, [caster]))
        else:
            effect = result.effect
            assert effect is not None
            target_mp.active_effects.append(effect)
            if result.shifted is not None:  # Req 45.17, 45.37: Shifted_Positions to the Target
                target_mp.shifted_positions = (
                    target_mp.shifted_positions | result.shifted.positions
                )
            self._resync_typing(target_mp, now)
            payload["start_time"] = self._to_ms(effect.start)
            payload["expiry_time"] = self._to_ms(effect.expiry)
            emits.append(("effect_started", broadcast.effect_event_view(effect, self._to_ms), None))

        seen[req.activation_request_id] = payload  # Req 15.11
        logger.info(
            "power_activation room=%s match=%s caster=%s target=%s power=%s blocked=%s",
            room.room_code, req.match_id, caster, result.target_id, req.power, result.blocked,
        )
        for name, body, recipients in emits:
            await ctx.service._emit(room.room_code, name, body, recipients)
        return payload

    @staticmethod
    def _resync_typing(mp: Any, now: float) -> None:
        fx = power_engine.input_effects_view(mp.active_effects, now)
        mp.typing = power_engine.sync_effect_transitions(
            mp.typing, fx.double_tap_active, fx.phantom_fingers_active
        )

    def _reject(
        self, reason: R, req: ActivationRequest, caster_mp: Any, seen: dict[str, Any]
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"ok": False, "reason": reason.value}
        if reason is R.DUPLICATE_REQUEST:
            payload["original"] = seen.get(req.activation_request_id)
        elif reason not in _PRE_C and caster_mp is not None:
            seen[req.activation_request_id] = payload  # Req 15.11
        return payload
