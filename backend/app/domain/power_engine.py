"""Pure power engine: Effect/Ward model and activation validation (no I/O, no clock reads).

All times are Game_Server_Clock monotonic seconds passed in by the caller.
Inputs are immutable; functions return new values and never mutate arguments.
Requirements 15.2, 15.3, 15.6, 15.7, 16.x, 17.x, amended by Requirement 45
(ten-Power roster, Loadout gating, Self_Powers, Iron Will Ward, Exorcism,
Sudden Shift position selection).
"""

from __future__ import annotations

import hashlib
import random
from dataclasses import dataclass, field
from typing import Collection, Mapping, Optional, Sequence

from app.config import _ROSTER_DEFAULTS, OFFENSIVE_POWERS, POWERS, SELF_POWERS
from app.domain.errors import ActivationRejectionReason as R
from app.domain.typing_engine import (
    replace,
    ActiveEffectsView,
    KeystrokeOutcome,
    PlayerTypingState,
    TypedEntry,
    as_typed_buffer,
    apply_normal_typing,
    expected_char,
)

(
    PHANTOM_FINGERS,
    SHADOW_FLICKER,
    SUDDEN_SHIFT,
    DOUBLE_TAP_CURSE,
    MIRROR_CURSE,
    BACKSPACE_BAN,
    EXORCISM,
    IRON_WILL,
    BLOOD_TAX,
    ADRENALINE_RUSH,
    INVERT_CURSE,
    THE_WATCHER,
    THE_VISITOR,
) = POWERS

JUMPSCARE_POWERS: frozenset[str] = frozenset({THE_WATCHER, THE_VISITOR})
JUMPSCARE_GAP_SECONDS: float = 25.0

# Req 45.1 defaults (seconds); EXORCISM is instant (0). Callers may pass
# GameConfig.power_durations instead.
DEFAULT_DURATIONS: Mapping[str, float] = {p: _ROSTER_DEFAULTS[p][1] for p in POWERS}
DEFAULT_COOLDOWN_SECONDS: float = 5

# Req 45.17: Sudden Shift window length and selection probability (1 in 3).
SHIFT_WINDOW = 60
SHIFT_ONE_IN = 3


@dataclass(frozen=True)
class Effect:
    power: str
    caster_id: str
    target_id: str  # == caster_id for a Self_Power (Req 45.13)
    start: float  # monotonic
    expiry: float  # monotonic


@dataclass(frozen=True)
class Ward:
    """IRON_WILL's protection on its Caster. A Ward is not a Curse (Req 45 glossary)."""

    caster_id: str  # the warded Player
    start: float
    expiry: float
    consumed: bool = False  # True once it has blocked one activation (Req 45.34)


@dataclass(frozen=True)
class ShiftedPositions:
    target_id: str
    positions: frozenset[int]  # Req 45.17, 45.30


def effect_active(effect: Effect, now_monotonic: float) -> bool:
    """start <= now < expiry (Req 17.2, 22.2)."""
    return effect.start <= now_monotonic < effect.expiry


def ward_active(ward: Optional[Ward], now: float) -> bool:
    """A Ward is up while unconsumed and start <= now < expiry (Req 45.23)."""
    return ward is not None and not ward.consumed and ward.start <= now < ward.expiry


@dataclass(frozen=True)
class ActivationRequest:
    """Client payload. Carries no caster: the caster comes from the channel (Req 16.10).

    ``target_player_id`` is ignored for a Self_Power (Req 45.13).
    """

    match_id: str
    activation_request_id: str
    power: str
    target_player_id: Optional[str] = None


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


def effective_target(request: ActivationRequest, caster_id: str) -> Optional[str]:
    """The Caster for a Self_Power (payload target ignored), else the payload target."""
    if request.power in SELF_POWERS:
        return caster_id
    return request.target_player_id


# ---------------------------------------------------------------------------
# Sudden Shift position selection (Req 45.17, 45.31)
# ---------------------------------------------------------------------------


def _shift_rng(match_seed: int, power: str, caster_id: str, target_id: str,
               activation_order: int, cursor: int) -> random.Random:
    """Deterministic generator keyed by Match_Seed, Power, Caster, Target and activation order.

    A SHA-256 digest of the key is the seed: Python's ``hash`` is salted per process
    and tuple seeds are not supported by ``random.Random``.
    """
    key = f"{match_seed}|{power}|{caster_id}|{target_id}|{activation_order}|{cursor}"
    return random.Random(int.from_bytes(hashlib.sha256(key.encode()).digest(), "big"))


def select_shifted_positions(
    match_seed: int,
    target_id: str,
    cursor: int,
    text_stream: str,
    caster_id: str = "",
    activation_order: int = 0,
) -> frozenset[int]:
    """Positions p with cursor <= p < cursor+60 whose stream character is a lowercase letter,
    each chosen with probability 1 in 3 from a generator seeded by the Match_Seed.

    One draw is made per position of the window in index order, so the result is a pure
    function of its arguments. ``cursor`` is the Typed_Buffer length of the Target.
    """
    rng = _shift_rng(match_seed, SUDDEN_SHIFT, caster_id, target_id, activation_order, cursor)
    chosen = set()
    start = max(0, cursor)
    for p in range(start, min(start + SHIFT_WINDOW, len(text_stream))):
        draw = rng.randrange(SHIFT_ONE_IN)
        ch = text_stream[p]
        if "a" <= ch <= "z" and draw == 0:
            chosen.add(p)
    return frozenset(chosen)


def shifted_after_end(positions: Collection[int], buffer_length: int) -> frozenset[int]:
    """Req 45.30: when SUDDEN_SHIFT expires or is cleansed, positions at or after the
    Typed_Buffer length are dropped; positions before it are kept until they revert."""
    return frozenset(p for p in positions if p < buffer_length)


# ---------------------------------------------------------------------------
# Validation (Req 45.14: Req 15.2 order (a)-(k) amended with (e2) and (l))
# ---------------------------------------------------------------------------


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
    *,
    loadout: Collection[str],
    caster_has_active_curse: bool = False,
) -> Optional[R]:
    """First failing check in the order (a)-(l) of Req 45.14, or None on success.

    (e2) rejects a Power outside ``loadout`` (the Caster's Loadout_Snapshot). (h) applies to
    Offensive_Powers only. ``target_already_has_effect`` is the (k) input: an Effect of the
    same Power on the Target, or an Effect/Ward of the Caster for ADRENALINE_RUSH and
    IRON_WILL; it is not consulted for EXORCISM, which creates no Effect. (l) rejects
    EXORCISM while the Caster has no active Curse.
    """
    power = request.power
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
    if power not in POWERS:  # (e)
        return R.INVALID_POWER
    if power not in loadout:  # (e2)
        return R.NOT_IN_LOADOUT
    if match_view.match_state != "RACING":  # (f)
        return R.NOT_RACING
    if caster_status.finished:  # (g)
        return R.CASTER_FINISHED
    if caster_status.dnf:
        return R.CASTER_DNF
    if power in OFFENSIVE_POWERS:  # (h) Self_Powers skip the Target checks
        if target_view.is_self or not target_view.exists_in_room:
            return R.INVALID_TARGET
        if (target_view.finished or target_view.dnf or target_view.left
                or target_view.disconnected):
            return R.TARGET_UNAVAILABLE
    if not cooldown_ready:  # (i)
        return R.COOLDOWN
    if charge_count < 1:  # (j)
        return R.NO_CHARGE
    if power != EXORCISM and target_already_has_effect:  # (k)
        return R.ALREADY_ACTIVE
    if power == EXORCISM and not caster_has_active_curse:  # (l)
        return R.NO_ACTIVE_CURSE
    return None


def cooldown_ready(last_success_at: Optional[float], now: float,
                   cooldown_seconds: float = DEFAULT_COOLDOWN_SECONDS) -> bool:
    """True when no prior success or cooldown elapsed since the last successful activation."""
    return last_success_at is None or now - last_success_at >= cooldown_seconds


def has_active_effect(effects: Sequence[Effect], target_id: str, power: str, now: float) -> bool:
    return any(e.target_id == target_id and e.power == power and effect_active(e, now)
               for e in effects)


def has_active_curse(effects: Sequence[Effect], player_id: str, now: float) -> bool:
    """A Curse is an active Effect of an Offensive_Power on the Player (Req 45 glossary)."""
    return any(e.target_id == player_id and e.power in OFFENSIVE_POWERS and effect_active(e, now)
               for e in effects)


def already_active(effects: Sequence[Effect], wards: Sequence[Ward], power: str,
                   subject_id: str, now: float) -> bool:
    """Check (k) input. ``subject_id`` is the Target (Offensive_Power) or the Caster
    (Self_Power). IRON_WILL looks at an active Ward, EXORCISM never conflicts (Req 45.15)."""
    if power == EXORCISM:
        return False
    if power == IRON_WILL:
        return any(w.caster_id == subject_id and ward_active(w, now) for w in wards)
    return has_active_effect(effects, subject_id, power, now)


# ---------------------------------------------------------------------------
# Ward lifecycle and Exorcism (Req 45.22, 45.23, 45.26, 45.34)
# ---------------------------------------------------------------------------


def apply_ward_block(
    wards: Sequence[Ward], target_id: str, power: str, now: float
) -> tuple[bool, tuple[Ward, ...], Optional[Ward]]:
    """Block the first Offensive_Power against a warded Target.

    Returns ``(blocked, new_wards, consumed_ward)``. Only an Offensive_Power is ever
    blocked; a Self_Power never is. The blocking Ward ends at ``now`` and is marked
    consumed, so the next Offensive_Power is not blocked. Other Wards are unchanged.
    """
    if power not in OFFENSIVE_POWERS:
        return False, tuple(wards), None
    for i, w in enumerate(wards):
        if w.caster_id == target_id and ward_active(w, now):
            ended = Ward(w.caster_id, w.start, min(w.expiry, now), True)
            return True, tuple(wards[:i]) + (ended,) + tuple(wards[i + 1:]), ended
    return False, tuple(wards), None


def prune_wards(wards: Sequence[Ward], now: float) -> tuple[Ward, ...]:
    """Drop consumed and expired Wards."""
    return tuple(w for w in wards if not w.consumed and now < w.expiry)


def cleanse_curses(
    effects: Sequence[Effect], player_id: str, now: float
) -> tuple[tuple[Effect, ...], tuple[Effect, ...]]:
    """EXORCISM: end every Curse on ``player_id`` at once (Req 45.22).

    Returns ``(remaining, cleansed)``. Effects of Self_Powers (ADRENALINE_RUSH) and every
    Effect on other Players are kept (Req 45.26); Wards are not Effects and are untouched
    by construction. No immunity is created.
    """
    remaining, cleansed = [], []
    for e in effects:
        if e.target_id == player_id and e.power in OFFENSIVE_POWERS:
            if effect_active(e, now):
                cleansed.append(e)
        else:
            remaining.append(e)
    return tuple(remaining), tuple(cleansed)


@dataclass(frozen=True)
class ActivationSuccess:
    power: str
    caster_id: str
    target_id: str
    # The Effect created. None for EXORCISM, IRON_WILL (a Ward) and a Ward-blocked activation.
    effect: Optional[Effect]
    caster_last_activation_at: float  # new cooldown timestamp
    charges_after: int
    ward: Optional[Ward] = None  # IRON_WILL: the new Ward on the Caster
    blocked: bool = False  # Ward blocked an Offensive_Power (Req 45.34)
    consumed_ward: Optional[Ward] = None  # the Ward that blocked, now ended
    cleansed: tuple[Effect, ...] = ()  # EXORCISM: Curses ended on the Caster
    shifted: Optional[ShiftedPositions] = None  # SUDDEN_SHIFT: positions for the Target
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
    *,
    loadout: Collection[str] = POWERS,
    wards: Sequence[Ward] = (),
    match_seed: int = 0,
    text_stream: str = "",
    target_cursor: int = 0,
    activation_order: int = 0,
) -> ActivationSuccess | ActivationFailure:
    """Validate and, on success, build the result. Pure: caller applies the results.

    ``effects`` and ``wards`` cover every Player of the Match. A failure leaves everything
    unchanged (no cooldown start, no charge, no Effect). ``loadout`` is the Caster's
    Loadout_Snapshot; it defaults to the whole roster only so callers without a Loadout
    store keep working (task 38.1 supplies the real snapshot).
    """
    power = request.power
    target_id = effective_target(request, caster_id)
    subject = caster_id if power in SELF_POWERS else target_id
    if power in OFFENSIVE_POWERS and target_id is None:  # no Target named: check (h)
        target_view = TargetView(exists_in_room=False)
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
        subject is not None and already_active(effects, wards, power, subject, now),
        loadout=loadout,
        caster_has_active_curse=has_active_curse(effects, caster_id, now),
    )
    if reason is not None:
        original = seen_outcomes.get(request.activation_request_id) \
            if reason is R.DUPLICATE_REQUEST else None
        return ActivationFailure(reason, original)
    return resolve_activation(
        request, caster_id, now, charge_count - 1, effects, wards, durations,
        match_seed=match_seed, text_stream=text_stream, target_cursor=target_cursor,
        activation_order=activation_order,
    )


def resolve_activation(
    request: ActivationRequest,
    caster_id: str,
    now: float,
    charges_after: int,
    effects: Sequence[Effect],
    wards: Sequence[Ward],
    durations: Mapping[str, float] = DEFAULT_DURATIONS,
    *,
    match_seed: int = 0,
    text_stream: str = "",
    target_cursor: int = 0,
    activation_order: int = 0,
) -> ActivationSuccess:
    """Result of an activation that already passed validation and the charge deduction.

    EXORCISM: Curses on the Caster end, no Effect. IRON_WILL: a Ward, no Effect. An
    Offensive_Power against a warded Target is blocked (Req 45.34). Anything else creates
    one Effect (Self_Powers on the Caster), and SUDDEN_SHIFT also selects its positions.
    """
    power = request.power
    target_id = effective_target(request, caster_id)
    assert target_id is not None  # an Offensive_Power passed (h), so the target exists
    if power == EXORCISM:  # no Effect, no immunity (Req 45.22)
        _, cleansed = cleanse_curses(effects, caster_id, now)
        return ActivationSuccess(power, caster_id, caster_id, None, now, charges_after,
                                 cleansed=cleansed)
    if power == IRON_WILL:  # Ward on the Caster (Req 45.23)
        ward = Ward(caster_id, now, now + durations[power])
        return ActivationSuccess(power, caster_id, caster_id, None, now, charges_after,
                                 ward=ward)
    if power in OFFENSIVE_POWERS:
        blocked, _, consumed = apply_ward_block(wards, target_id, power, now)
        if blocked:  # charge spent, cooldown started, no Effect (Req 45.34)
            return ActivationSuccess(power, caster_id, target_id, None, now, charges_after,
                                     blocked=True, consumed_ward=consumed)
    effect = Effect(power, caster_id, target_id, now, now + durations[power])
    shifted = None
    if power == SUDDEN_SHIFT:
        shifted = ShiftedPositions(
            target_id,
            select_shifted_positions(match_seed, target_id, target_cursor, text_stream,
                                     caster_id, activation_order),
        )
    return ActivationSuccess(power, caster_id, target_id, effect, now, charges_after,
                             shifted=shifted)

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

    Reads the Powers the keystroke pipeline branches on; SHADOW_FLICKER and MIRROR_CURSE\n    are presentation-only (Req 45.25).
    """
    active = {e.power for e in effects if effect_active(e, now)}
    return ActiveEffectsView(
        double_tap_active=DOUBLE_TAP_CURSE in active,
        phantom_fingers_active=PHANTOM_FINGERS in active,
        sudden_shift_active=SUDDEN_SHIFT in active,
        backspace_ban_active=BACKSPACE_BAN in active,
        adrenaline_active=ADRENALINE_RUSH in active,
        blood_tax_active=BLOOD_TAX in active,
    )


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
    state: PlayerTypingState, passage: str, key: str, shifted: Collection[int] = frozenset()
) -> KeystrokeOutcome:
    """DT without PF (Req 19.1-19.6). ``key`` is a printable character."""
    if _buffer_full(state, passage):  # 19.6 / 10.5
        return KeystrokeOutcome("NO_OP", state)
    armed = state.armed_character
    if armed is None:
        if key == expected_char(passage, len(state.typed_buffer), shifted):  # 19.2, 45.24
            return KeystrokeOutcome("ARMED", replace(state, armed_character=key))
        return KeystrokeOutcome("NO_OP", _count_incorrect(state))  # 19.5
    if key == armed:  # 19.3: registering press, normal append rules
        return apply_normal_typing(replace(state, armed_character=None), passage, key, shifted)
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
    state: PlayerTypingState, passage: str, key: str, fx: ActiveEffectsView,
    shifted: Collection[int] = frozenset(),
) -> KeystrokeOutcome:
    """S8-S10 dispatch: exactly four paths (normal, DT, PF, DT+PF)."""
    if fx.double_tap_active and fx.phantom_fingers_active:
        return apply_double_tap_plus_phantom(state, passage, key)
    if fx.double_tap_active:
        return apply_double_tap_only(state, passage, key, shifted)
    if fx.phantom_fingers_active:
        return apply_phantom_fingers_only(state, passage, key)
    return apply_normal_typing(state, passage, key, shifted)
