"""Pure power engine: Effect model and activation validation (no I/O, no clock reads).

All times are Game_Server_Clock monotonic seconds passed in by the caller.
Inputs are immutable; functions return new values and never mutate arguments.
Requirements 15.2, 15.3, 15.6, 15.7, 16.x, 17.x.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Mapping, Optional, Sequence

from app.domain.errors import ActivationRejectionReason as R
from app.domain.typing_engine import (
    replace,
    ActiveEffectsView,
    KeystrokeOutcome,
    PlayerTypingState,
    TypedEntry,
    as_typed_buffer,
    apply_normal_typing,
)

FLIP_CURSE = "FLIP_CURSE"
DOUBLE_TAP_CURSE = "DOUBLE_TAP_CURSE"
FOG_OF_FEAR = "FOG_OF_FEAR"
PHANTOM_FINGERS = "PHANTOM_FINGERS"

POWERS: tuple[str, ...] = (FLIP_CURSE, DOUBLE_TAP_CURSE, FOG_OF_FEAR, PHANTOM_FINGERS)

# Req 15.7 defaults (seconds). Callers may pass GameConfig.power_durations instead.
DEFAULT_DURATIONS: Mapping[str, float] = {
    FLIP_CURSE: 5,
    DOUBLE_TAP_CURSE: 7,
    FOG_OF_FEAR: 5,
    PHANTOM_FINGERS: 5,
}
DEFAULT_COOLDOWN_SECONDS: float = 5


@dataclass(frozen=True)
class Effect:
    power: str
    caster_id: str
    target_id: str
    start: float  # monotonic
    expiry: float  # monotonic


def effect_active(effect: Effect, now_monotonic: float) -> bool:
    """start <= now < expiry (Req 17.2, 22.2)."""
    return effect.start <= now_monotonic < effect.expiry


@dataclass(frozen=True)
class ActivationRequest:
    """Client payload. Carries no caster: the caster comes from the channel (Req 16.10)."""

    match_id: str
    activation_request_id: str
    power: str
    target_player_id: str


@dataclass(frozen=True)
class MatchStatusView:
    is_current_match: bool
    is_closed_match: bool
    match_state: str  # COUNTDOWN | RACING | FINISHED | CANCELLED (LOBBY when no match)


@dataclass(frozen=True)
class CasterStatusView:
    finished: bool = False
    dnf: bool = False


@dataclass(frozen=True)
class TargetView:
    exists_in_room: bool = True
    is_self: bool = False
    finished: bool = False
    dnf: bool = False
    left: bool = False
    disconnected: bool = False


def validate_activation(
    request: ActivationRequest,
    caster_room_membership: bool,
    match_view: MatchStatusView,
    seen_request_ids: frozenset[str],
    rate_limiter_ok: bool,
    caster_status: CasterStatusView,
    target_view: TargetView,
    cooldown_ready: bool,
    charge_count: int,
    target_already_has_effect: bool,
) -> Optional[R]:
    """First failing check in the order (a)-(k) of Req 15.2, or None on success."""
    if not caster_room_membership:  # (a)
        return R.NOT_MEMBER
    if match_view.is_closed_match:  # (b) closed takes precedence
        return R.MATCH_CLOSED
    if not match_view.is_current_match:
        return R.WRONG_MATCH
    if request.activation_request_id in seen_request_ids:  # (c)
        return R.DUPLICATE_REQUEST
    if not rate_limiter_ok:  # (d)
        return R.RATE_LIMITED
    if request.power not in POWERS:  # (e)
        return R.INVALID_POWER
    if match_view.match_state != "RACING":  # (f)
        return R.NOT_RACING
    if caster_status.finished:  # (g)
        return R.CASTER_FINISHED
    if caster_status.dnf:
        return R.CASTER_DNF
    if target_view.is_self or not target_view.exists_in_room:  # (h)
        return R.INVALID_TARGET
    if target_view.finished or target_view.dnf or target_view.left or target_view.disconnected:
        return R.TARGET_UNAVAILABLE
    if not cooldown_ready:  # (i)
        return R.COOLDOWN
    if charge_count < 1:  # (j)
        return R.NO_CHARGE
    if target_already_has_effect:  # (k)
        return R.ALREADY_ACTIVE
    return None


def cooldown_ready(last_success_at: Optional[float], now: float,
                   cooldown_seconds: float = DEFAULT_COOLDOWN_SECONDS) -> bool:
    """True when no prior success or cooldown elapsed since the last successful activation."""
    return last_success_at is None or now - last_success_at >= cooldown_seconds


def has_active_effect(effects: Sequence[Effect], target_id: str, power: str, now: float) -> bool:
    return any(e.target_id == target_id and e.power == power and effect_active(e, now)
               for e in effects)


@dataclass(frozen=True)
class ActivationSuccess:
    effect: Effect
    caster_last_activation_at: float  # new cooldown timestamp
    charges_after: int
    ok: bool = field(default=True, init=False)


@dataclass(frozen=True)
class ActivationFailure:
    reason: R
    # For DUPLICATE_REQUEST: the originally recorded outcome (Req 15.10), else None.
    original_outcome: object = None
    ok: bool = field(default=False, init=False)


def activate_power(
    request: ActivationRequest,
    caster_id: str,  # from the authenticated channel binding, never the payload (Req 16.10)
    caster_room_membership: bool,
    match_view: MatchStatusView,
    seen_outcomes: Mapping[str, object],
    rate_limiter_ok: bool,
    caster_status: CasterStatusView,
    target_view: TargetView,
    last_success_at: Optional[float],
    charge_count: int,
    effects: Sequence[Effect],
    now: float,
    durations: Mapping[str, float] = DEFAULT_DURATIONS,
    cooldown_seconds: float = DEFAULT_COOLDOWN_SECONDS,
) -> ActivationSuccess | ActivationFailure:
    """Validate and, on success, build the Effect. Pure: caller applies the results.

    A failure leaves everything unchanged (no cooldown start, no charge, no Effect).
    """
    reason = validate_activation(
        request,
        caster_room_membership,
        match_view,
        frozenset(seen_outcomes),
        rate_limiter_ok,
        caster_status,
        target_view,
        cooldown_ready(last_success_at, now, cooldown_seconds),
        charge_count,
        has_active_effect(effects, request.target_player_id, request.power, now),
    )
    if reason is not None:
        original = seen_outcomes.get(request.activation_request_id) \
            if reason is R.DUPLICATE_REQUEST else None
        return ActivationFailure(reason, original)
    effect = Effect(request.power, caster_id, request.target_player_id,
                    now, now + durations[request.power])
    return ActivationSuccess(effect, now, charge_count - 1)


def prune_expired(effects: Sequence[Effect], now: float) -> tuple[Effect, ...]:
    """Drop effects whose expiry has passed; each judged independently (Req 17.1, 22.2).

    Effects not yet started are kept.
    """
    return tuple(e for e in effects if now < e.expiry)


def active_effects_for(effects: Sequence[Effect], target_id: str, now: float) -> tuple[Effect, ...]:
    return tuple(e for e in effects if e.target_id == target_id and effect_active(e, now))


def end_effects_on_target(effects: Sequence[Effect], target_id: str) -> tuple[Effect, ...]:
    """Remove every effect on a target (Target Finished/DNF/Match FINISHED, Req 17.5).

    Effects are keyed by target only: caster finish/DNF/disconnect/leave never
    removes them (Req 17.8, 17.11).
    """
    return tuple(e for e in effects if e.target_id != target_id)


def end_all_effects(effects: Sequence[Effect]) -> tuple[Effect, ...]:
    """Match FINISHED / return to LOBBY: no effects remain (Req 17.5, 17.9)."""
    return ()


# ---------------------------------------------------------------------------
# Input-affecting Powers (Req 19, 21, 22): pipeline steps S6, S8, S9
#
# Import direction: power_engine -> typing_engine. typing_engine.process_keystroke
# imports this module lazily inside the function to avoid a cycle.
#
# Transition mechanism: PlayerTypingState records which input-affecting Powers
# were active at the previous processed Keystroke (dt_was_active/pf_was_active).
# At S6 of each Keystroke, ``sync_effect_transitions`` compares them with the
# current activity (judged lazily at dequeue time) and clears the Armed_Character
# on the required boundaries. A service may also call it from the expiry sweep.
# ---------------------------------------------------------------------------


def input_effects_view(effects: Sequence[Effect], now: float) -> ActiveEffectsView:
    """Independent activity of the two input-affecting Powers at ``now``.

    FLIP_CURSE and FOG_OF_FEAR are deliberately never read (Req 22.5).
    """
    dt = any(e.power == DOUBLE_TAP_CURSE and effect_active(e, now) for e in effects)
    pf = any(e.power == PHANTOM_FINGERS and effect_active(e, now) for e in effects)
    return ActiveEffectsView(double_tap_active=dt, phantom_fingers_active=pf)


def sync_effect_transitions(
    state: PlayerTypingState, dt_active: bool, pf_active: bool
) -> PlayerTypingState:
    """Apply Armed_Character transitions caused by Effect start/expiry.

    - DT expires (19.10) or DT starts (22.13: starts with no Armed_Character): clear.
    - PF expires while DT remains active (22.12): clear (placeholders stay).
    - PF starts while DT active: keep the Armed_Character (21.10, 22.14).
    """
    armed = state.armed_character
    if state.dt_was_active != dt_active or (
        state.pf_was_active and not pf_active and dt_active
    ):
        armed = None
    if not dt_active:
        armed = None
    return replace(
        state,
        armed_character=armed,
        dt_was_active=dt_active,
        pf_was_active=pf_active,
    )


def _buffer_full(state: PlayerTypingState, passage: str) -> bool:
    return len(state.typed_buffer) >= len(passage)


def _count_incorrect(state: PlayerTypingState) -> PlayerTypingState:
    return replace(state, counted_total=state.counted_total + 1)


def apply_double_tap_only(
    state: PlayerTypingState, passage: str, key: str
) -> KeystrokeOutcome:
    """DT without PF (Req 19.1-19.6). ``key`` is a printable character."""
    if _buffer_full(state, passage):  # 19.6 / 10.5
        return KeystrokeOutcome("NO_OP", state)
    armed = state.armed_character
    if armed is None:
        if key == passage[len(state.typed_buffer)]:  # 19.2
            return KeystrokeOutcome("ARMED", replace(state, armed_character=key))
        return KeystrokeOutcome("NO_OP", _count_incorrect(state))  # 19.5
    if key == armed:  # 19.3: registering press, normal append rules
        return apply_normal_typing(replace(state, armed_character=None), passage, key)
    # 19.4: wrong press clears the Armed_Character, never appends
    return KeystrokeOutcome("NO_OP", _count_incorrect(replace(state, armed_character=None)))


def apply_phantom_fingers_only(
    state: PlayerTypingState, passage: str, key: str
) -> KeystrokeOutcome:
    """PF without DT (Req 21.1-21.6): append one placeholder, ignore the key."""
    if _buffer_full(state, passage):  # 21.5
        return KeystrokeOutcome("NO_OP", state)
    return KeystrokeOutcome("APPLIED", _append_phantom(state))


def _append_phantom(state: PlayerTypingState) -> PlayerTypingState:
    # Never counted; placeholder never matches, so Peak_Progress is unaffected.
    return replace(state, typed_buffer=as_typed_buffer(state.typed_buffer) + (TypedEntry.phantom(),))


def apply_double_tap_plus_phantom(
    state: PlayerTypingState, passage: str, key: str
) -> KeystrokeOutcome:
    """DT and PF both active (Req 22.6-22.9). Nothing is ever counted."""
    if _buffer_full(state, passage):  # 22.9
        return KeystrokeOutcome("NO_OP", state)
    if state.armed_character is not None and key == state.armed_character:  # 22.7
        return KeystrokeOutcome(
            "APPLIED", _append_phantom(replace(state, armed_character=None))
        )
    # 22.6 arm any character / 22.8 replace a differing one
    return KeystrokeOutcome("ARMED", replace(state, armed_character=key))


def apply_printable(
    state: PlayerTypingState, passage: str, key: str, fx: ActiveEffectsView
) -> KeystrokeOutcome:
    """S8-S10 dispatch: exactly four paths (normal, DT, PF, DT+PF)."""
    if fx.double_tap_active and fx.phantom_fingers_active:
        return apply_double_tap_plus_phantom(state, passage, key)
    if fx.double_tap_active:
        return apply_double_tap_only(state, passage, key)
    if fx.phantom_fingers_active:
        return apply_phantom_fingers_only(state, passage, key)
    return apply_normal_typing(state, passage, key)