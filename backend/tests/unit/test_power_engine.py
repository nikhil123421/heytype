"""Unit tests for the ten-Power engine (tasks 36.1, 36.5; Requirement 45)."""

import pytest

from app.config import OFFENSIVE_POWERS, POWERS, SELF_POWERS
from app.domain.errors import ActivationRejectionReason as R
from app.domain.power_engine import (
    DEFAULT_DURATIONS, ActivationFailure, ActivationRequest, ActivationSuccess,
    CasterStatusView, Effect, MatchStatusView, TargetView, Ward, activate_power,
    apply_ward_block, cleanse_curses, effect_active, end_all_effects,
    end_effects_on_target, has_active_curse, prune_expired, prune_wards,
    select_shifted_positions, shifted_after_end, validate_activation, ward_active,
)

PF, SF, SS, DT, MC, BB, EX, IW, BT, AR = POWERS[:10]  # the roster grew past ten; these tests cover the first ten
OK_MATCH = MatchStatusView(True, False, "RACING")
STREAM = "the quick brown fox jumps over the lazy dog. " * 4 + "ABC DEF 123 !?"


def req(power=MC, rid="req-00000001", target="t"):
    return ActivationRequest("m1", rid, power, target)


def act(**kw):
    args = dict(request=req(), caster_id="c", caster_room_membership=True,
                match_view=OK_MATCH, seen_outcomes={}, rate_limiter_ok=True,
                caster_status=CasterStatusView(), target_view=TargetView(),
                last_success_at=None, charge_count=1, effects=(), now=100.0)
    args.update(kw)
    return activate_power(**args)


def curse_on(player="c", power=MC, start=99.0, end=104.0):
    return Effect(power, "x", player, start, end)


def test_roster_shape():
    assert len(POWERS) == 11 and set(DEFAULT_DURATIONS) == set(POWERS)  # ten + INVERT_CURSE (migration 0011)
    assert OFFENSIVE_POWERS | SELF_POWERS == set(POWERS) and not (OFFENSIVE_POWERS & SELF_POWERS)
    assert DEFAULT_DURATIONS[EX] == 0 and DEFAULT_DURATIONS[IW] == 8
    assert DEFAULT_DURATIONS[DT] == 6  # changed from 7 (Req 45.3)


def test_effect_active_boundaries():
    e = Effect(MC, "c", "t", 10.0, 15.0)
    assert not effect_active(e, 9.999)
    assert effect_active(e, 10.0)
    assert effect_active(e, 14.999)
    assert not effect_active(e, 15.0)


@pytest.mark.parametrize("power", sorted(OFFENSIVE_POWERS | {AR}))
def test_effect_powers_create_effect_with_duration(power):
    target = "c" if power in SELF_POWERS else "t"
    r = act(request=req(power), charge_count=3, now=50.0)
    assert isinstance(r, ActivationSuccess)
    assert r.effect == Effect(power, "c", target, 50.0, 50.0 + DEFAULT_DURATIONS[power])
    assert r.caster_last_activation_at == 50.0
    assert r.charges_after == 2
    assert r.ward is None and not r.blocked


def test_caster_from_channel_not_payload():
    r = act(caster_id="bound")
    assert r.effect.caster_id == "bound"


# --- Self_Power targeting (Req 45.13) ----------------------------------------


@pytest.mark.parametrize("power", sorted(SELF_POWERS))
@pytest.mark.parametrize("payload_target", [None, "t", "c", "ghost"])
def test_self_power_always_targets_caster(power, payload_target):
    kw = dict(request=req(power, target=payload_target),
              effects=(curse_on("c"),),
              # Target checks are skipped for Self_Powers even when the payload target is bad.
              target_view=TargetView(is_self=True, exists_in_room=False, dnf=True))
    r = act(**kw)
    assert r.ok and r.target_id == "c"
    if r.effect is not None:
        assert r.effect.target_id == "c"
    if r.ward is not None:
        assert r.ward.caster_id == "c"


def test_offensive_power_without_target_is_invalid_target():
    assert act(request=req(MC, target=None)).reason is R.INVALID_TARGET


@pytest.mark.parametrize("power", sorted(OFFENSIVE_POWERS))
def test_offensive_power_keeps_target_checks(power):
    assert act(request=req(power), target_view=TargetView(is_self=True)).reason is R.INVALID_TARGET
    assert act(request=req(power), target_view=TargetView(dnf=True)).reason is R.TARGET_UNAVAILABLE


# --- rejections (Req 45.14) --------------------------------------------------


@pytest.mark.parametrize("kw,reason", [
    (dict(caster_room_membership=False), R.NOT_MEMBER),
    (dict(match_view=MatchStatusView(False, True, "FINISHED")), R.MATCH_CLOSED),
    (dict(match_view=MatchStatusView(False, False, "RACING")), R.WRONG_MATCH),
    (dict(seen_outcomes={"req-00000001": "orig"}), R.DUPLICATE_REQUEST),
    (dict(rate_limiter_ok=False), R.RATE_LIMITED),
    (dict(request=req("BOGUS")), R.INVALID_POWER),
    (dict(request=req("FLIP_CURSE")), R.INVALID_POWER),  # removed Power
    (dict(request=req("FOG_OF_FEAR")), R.INVALID_POWER),  # removed Power
    (dict(loadout=(PF, SF)), R.NOT_IN_LOADOUT),
    (dict(loadout=()), R.NOT_IN_LOADOUT),
    (dict(match_view=MatchStatusView(True, False, "COUNTDOWN")), R.NOT_RACING),
    (dict(match_view=MatchStatusView(True, False, "LOBBY")), R.NOT_RACING),
    (dict(caster_status=CasterStatusView(finished=True)), R.CASTER_FINISHED),
    (dict(caster_status=CasterStatusView(dnf=True)), R.CASTER_DNF),
    (dict(target_view=TargetView(is_self=True)), R.INVALID_TARGET),
    (dict(target_view=TargetView(exists_in_room=False)), R.INVALID_TARGET),
    (dict(target_view=TargetView(finished=True)), R.TARGET_UNAVAILABLE),
    (dict(target_view=TargetView(dnf=True)), R.TARGET_UNAVAILABLE),
    (dict(target_view=TargetView(left=True)), R.TARGET_UNAVAILABLE),
    (dict(target_view=TargetView(disconnected=True)), R.TARGET_UNAVAILABLE),
    (dict(last_success_at=98.0), R.COOLDOWN),
    (dict(charge_count=0), R.NO_CHARGE),
    (dict(effects=(Effect(MC, "x", "t", 99.0, 104.0),)), R.ALREADY_ACTIVE),
    (dict(request=req(EX), effects=()), R.NO_ACTIVE_CURSE),
])
def test_each_rejection(kw, reason):
    r = act(**kw)
    assert isinstance(r, ActivationFailure) and r.reason is reason


def test_duplicate_returns_original_outcome():
    r = act(seen_outcomes={"req-00000001": "orig"})
    assert r.original_outcome == "orig"


def test_precedence_first_failing_wins():
    # Everything fails; peel the checks off in the (a)-(l) order of Req 45.14.
    kw = dict(
        request=req("BOGUS"),
        caster_room_membership=False,
        match_view=MatchStatusView(False, True, "COUNTDOWN"),
        seen_outcomes={"req-00000001": 1},
        rate_limiter_ok=False,
        loadout=(),
        caster_status=CasterStatusView(finished=True, dnf=True),
        target_view=TargetView(is_self=True, finished=True),
        last_success_at=99.0,
        charge_count=0,
        effects=(Effect(MC, "x", "t", 99.0, 104.0),),
    )
    assert act(**kw).reason is R.NOT_MEMBER
    kw["caster_room_membership"] = True
    assert act(**kw).reason is R.MATCH_CLOSED
    kw["match_view"] = MatchStatusView(True, False, "COUNTDOWN")
    assert act(**kw).reason is R.DUPLICATE_REQUEST
    kw["seen_outcomes"] = {}
    assert act(**kw).reason is R.RATE_LIMITED
    kw["rate_limiter_ok"] = True
    assert act(**kw).reason is R.INVALID_POWER  # (e)
    kw["request"] = req()
    assert act(**kw).reason is R.NOT_IN_LOADOUT  # (e2) before NOT_RACING
    kw["loadout"] = POWERS
    assert act(**kw).reason is R.NOT_RACING
    kw["match_view"] = OK_MATCH
    assert act(**kw).reason is R.CASTER_FINISHED
    kw["caster_status"] = CasterStatusView(dnf=True)
    assert act(**kw).reason is R.CASTER_DNF
    kw["caster_status"] = CasterStatusView()
    assert act(**kw).reason is R.INVALID_TARGET
    kw["target_view"] = TargetView(finished=True)
    assert act(**kw).reason is R.TARGET_UNAVAILABLE
    kw["target_view"] = TargetView()
    assert act(**kw).reason is R.COOLDOWN
    kw["last_success_at"] = None
    assert act(**kw).reason is R.NO_CHARGE
    kw["charge_count"] = 1
    assert act(**kw).reason is R.ALREADY_ACTIVE
    kw["effects"] = ()
    assert isinstance(act(**kw), ActivationSuccess)


def test_exorcism_precedence_l_is_last():
    # Self_Power: (h) is skipped, so a hostile target view never matters.
    kw = dict(request=req(EX, target="ghost"), target_view=TargetView(exists_in_room=False),
              last_success_at=99.0, charge_count=0)
    assert act(**kw).reason is R.COOLDOWN
    kw["last_success_at"] = None
    assert act(**kw).reason is R.NO_CHARGE  # NO_CHARGE precedes NO_ACTIVE_CURSE
    kw["charge_count"] = 1
    assert act(**kw).reason is R.NO_ACTIVE_CURSE
    kw["effects"] = (curse_on("c"),)
    assert act(**kw).ok


def test_loadout_gating_is_exact():
    for p in POWERS:
        loadout = tuple(q for q in POWERS if q != p)
        effects = (curse_on("c"),)  # lets EXORCISM pass (l)
        out = act(request=req(p), loadout=loadout, effects=effects)
        assert out.reason is R.NOT_IN_LOADOUT, p
        assert act(request=req(p), loadout=(p,), effects=effects).ok, p


def test_not_in_loadout_deducts_nothing_and_starts_no_cooldown():
    out = act(loadout=(PF,), charge_count=2)
    assert not out.ok and not hasattr(out, "charges_after")
    assert not hasattr(out, "caster_last_activation_at")


def test_cooldown_from_last_success_and_not_started_by_rejection():
    assert act(last_success_at=95.0).ok  # exactly 5 s elapsed
    assert act(last_success_at=95.1).reason is R.COOLDOWN
    # a rejected attempt returns no new timestamp; caller's last_success_at is unchanged
    fail = act(charge_count=0)
    assert not fail.ok and not hasattr(fail, "caster_last_activation_at")
    # cooldown applies across powers, including Self_Powers (Req 45.15)
    assert act(request=req(SF), last_success_at=98.0).reason is R.COOLDOWN
    assert act(request=req(IW), last_success_at=98.0).reason is R.COOLDOWN


def test_different_powers_overlap_and_expired_same_power_does_not_block():
    other = (Effect(SF, "x", "t", 99.0, 104.0),)
    assert act(effects=other).ok
    expired = (Effect(MC, "x", "t", 90.0, 100.0),)  # expiry == now: expired
    assert act(effects=expired).ok
    # same power on a different target does not block
    assert act(effects=(Effect(MC, "x", "u", 99.0, 104.0),)).ok


def test_no_mutation_on_failure():
    effects = (Effect(MC, "x", "t", 99.0, 104.0),)
    seen = {"a": 1}
    r = act(effects=effects, seen_outcomes=seen)
    assert r.reason is R.ALREADY_ACTIVE
    assert effects == (Effect(MC, "x", "t", 99.0, 104.0),)
    assert seen == {"a": 1}


def test_validate_activation_direct_none_on_success():
    assert validate_activation(req(), True, OK_MATCH, frozenset(), True,
                               CasterStatusView(), TargetView(), True, 1, False,
                               loadout=POWERS) is None


# --- ALREADY_ACTIVE for Self_Powers (Req 45.15) ------------------------------


def test_adrenaline_rush_already_active_on_caster_only():
    own = (Effect(AR, "c", "c", 99.0, 104.0),)
    assert act(request=req(AR), effects=own).reason is R.ALREADY_ACTIVE
    assert act(request=req(AR), effects=(Effect(AR, "u", "u", 99.0, 104.0),)).ok
    assert act(request=req(AR), effects=(Effect(AR, "c", "c", 90.0, 100.0),)).ok  # expired


def test_iron_will_already_active_while_ward_up():
    ward = Ward("c", 99.0, 107.0)
    assert act(request=req(IW), wards=(ward,)).reason is R.ALREADY_ACTIVE
    assert act(request=req(IW), wards=(Ward("c", 90.0, 100.0),)).ok  # expired
    assert act(request=req(IW), wards=(Ward("c", 99.0, 107.0, consumed=True),)).ok
    assert act(request=req(IW), wards=(Ward("u", 99.0, 107.0),)).ok


# --- Iron Will (Req 45.23) ---------------------------------------------------


def test_iron_will_creates_ward_for_configured_duration_and_no_effect():
    r = act(request=req(IW, target="t"), now=50.0, charge_count=2)
    assert r.ok and r.effect is None
    assert r.ward == Ward("c", 50.0, 58.0, consumed=False)
    assert r.charges_after == 1 and r.caster_last_activation_at == 50.0
    assert r.target_id == "c"
    custom = act(request=req(IW), now=50.0, durations={IW: 3})
    assert custom.ward.expiry == 53.0


def test_ward_active_window_and_consumed():
    w = Ward("c", 10.0, 18.0)
    assert not ward_active(w, 9.9) and ward_active(w, 10.0) and ward_active(w, 17.99)
    assert not ward_active(w, 18.0)
    assert not ward_active(Ward("c", 10.0, 18.0, consumed=True), 12.0)
    assert not ward_active(None, 12.0)
    assert prune_wards((w, Ward("d", 0.0, 9.0), Ward("e", 10, 20, True)), 12.0) == (w,)


# --- Ward block (Req 45.34) ---------------------------------------------------


@pytest.mark.parametrize("power", sorted(OFFENSIVE_POWERS))
def test_ward_blocks_offensive_power(power):
    ward = Ward("t", 95.0, 103.0)
    r = act(request=req(power), wards=(ward,), charge_count=2, now=100.0)
    assert r.ok and r.blocked and r.effect is None and r.shifted is None
    assert r.charges_after == 1  # the charge is consumed
    assert r.caster_last_activation_at == 100.0  # the cooldown starts
    assert r.target_id == "t"
    assert r.consumed_ward == Ward("t", 95.0, 100.0, consumed=True)  # the Ward ends


def test_ward_blocks_only_the_first_offensive_activation():
    wards = (Ward("t", 95.0, 103.0),)
    blocked, wards, consumed = apply_ward_block(wards, "t", MC, 100.0)
    assert blocked and consumed is not None
    assert not ward_active(wards[0], 100.0)
    again = act(request=req(DT, rid="req-00000002"), wards=wards)
    assert again.ok and not again.blocked and again.effect.power == DT
    assert apply_ward_block(wards, "t", MC, 100.0)[0] is False


def test_ward_never_blocks_self_powers():
    ward = Ward("c", 95.0, 103.0)  # the Caster's own Ward
    for power in (AR, IW):
        r = act(request=req(power), wards=(ward,) if power != IW else ())
        assert r.ok and not r.blocked
    r = act(request=req(EX), wards=(ward,), effects=(curse_on("c"),))
    assert r.ok and not r.blocked and len(r.cleansed) == 1
    assert apply_ward_block((ward,), "c", EX, 100.0) == (False, (ward,), None)
    assert apply_ward_block((ward,), "c", AR, 100.0) == (False, (ward,), None)


def test_ward_on_other_player_or_expired_does_not_block():
    assert not act(wards=(Ward("u", 95.0, 103.0),)).blocked
    assert not act(wards=(Ward("t", 90.0, 100.0),)).blocked  # expiry == now
    assert not act(wards=(Ward("t", 101.0, 109.0),)).blocked  # not started
    assert not act(wards=(Ward("t", 95.0, 103.0, consumed=True),)).blocked


def test_ward_does_not_remove_curses_that_were_active_before_it():
    existing = (Effect(SF, "x", "t", 90.0, 110.0),)
    r = act(request=req(MC), effects=existing, wards=(Ward("t", 99.0, 107.0),))
    assert r.blocked
    assert existing == (Effect(SF, "x", "t", 90.0, 110.0),)
    assert has_active_curse(existing, "t", 100.0)


def test_validation_precedes_ward_block():
    ward = (Ward("t", 95.0, 103.0),)
    r = act(request=req(MC), wards=ward, effects=(Effect(MC, "x", "t", 99.0, 104.0),))
    assert r.reason is R.ALREADY_ACTIVE  # (k) first, the Ward stays unconsumed
    assert act(request=req(MC), wards=ward, charge_count=0).reason is R.NO_CHARGE
    assert act(request=req(MC), wards=ward, loadout=(PF,)).reason is R.NOT_IN_LOADOUT


# --- Exorcism (Req 45.22, 45.26) ---------------------------------------------


def test_exorcism_ends_every_curse_and_creates_nothing():
    curses = tuple(curse_on("c", p, 99.0, 110.0) for p in sorted(OFFENSIVE_POWERS))
    r = act(request=req(EX), effects=curses, charge_count=1)
    assert r.ok and r.effect is None and r.ward is None and not r.blocked
    assert set(r.cleansed) == set(curses)
    assert r.charges_after == 0 and r.caster_last_activation_at == 100.0
    remaining, cleansed = cleanse_curses(curses, "c", 100.0)
    assert remaining == () and set(cleansed) == set(curses)


def test_exorcism_clears_curses_only():
    ar = Effect(AR, "c", "c", 98.0, 103.0)
    mine = curse_on("c", BB)
    others = curse_on("u", MC)  # a Curse on another Player
    cast_by_caster = Effect(SF, "c", "u", 99.0, 104.0)  # the Caster's own offensive cast
    ward = Ward("c", 98.0, 106.0)
    effects = (mine, ar, others, cast_by_caster)
    remaining, cleansed = cleanse_curses(effects, "c", 100.0)
    assert cleansed == (mine,)
    assert remaining == (ar, others, cast_by_caster)
    r = act(request=req(EX), effects=effects, wards=(ward,))
    assert r.cleansed == (mine,)
    assert ward_active(ward, 100.0)  # the engine never touches the Ward (Req 45.26)


def test_exorcism_gives_no_immunity():
    effects = (curse_on("c", DT),)
    r = act(request=req(EX), effects=effects)
    assert r.ward is None and r.effect is None
    _, remaining_wards, _ = apply_ward_block((), "c", MC, 100.0)
    assert remaining_wards == ()  # no Ward exists, so a later Curse is not blocked
    after = act(request=req(MC, rid="req-00000002", target="c"),
                caster_id="x", effects=(), target_view=TargetView())
    assert after.ok and not after.blocked


def test_exorcism_counts_only_active_curses():
    expired = (curse_on("c", MC, 90.0, 100.0),)
    assert act(request=req(EX), effects=expired).reason is R.NO_ACTIVE_CURSE
    assert not has_active_curse((Effect(AR, "c", "c", 99.0, 104.0),), "c", 100.0)
    assert act(request=req(EX), effects=(Effect(AR, "c", "c", 99.0, 104.0),)).reason \
        is R.NO_ACTIVE_CURSE
    assert act(request=req(EX), effects=(curse_on("u"),)).reason is R.NO_ACTIVE_CURSE


def test_exorcism_rejection_leaves_inventory_untouched():
    out = act(request=req(EX), charge_count=3)
    assert not out.ok and not hasattr(out, "charges_after")


# --- Sudden Shift (Req 45.17, 45.30, 45.31) ----------------------------------


def test_select_shifted_positions_window_and_letters():
    for cursor in (0, 7, 100, len(STREAM) - 5):
        pos = select_shifted_positions(1234, "t", cursor, STREAM)
        assert all(cursor <= p < cursor + 60 and p < len(STREAM) for p in pos)
        assert all("a" <= STREAM[p] <= "z" for p in pos)


def test_select_shifted_positions_is_pure_and_seeded():
    a = select_shifted_positions(42, "t", 10, STREAM, "c", 3)
    assert a == select_shifted_positions(42, "t", 10, STREAM, "c", 3)
    variants = {
        select_shifted_positions(43, "t", 10, STREAM, "c", 3),
        select_shifted_positions(42, "u", 10, STREAM, "c", 3),
        select_shifted_positions(42, "t", 10, STREAM, "d", 3),
        select_shifted_positions(42, "t", 10, STREAM, "c", 4),
    }
    assert len(variants | {a}) > 1


def test_select_shifted_positions_rate_is_about_one_in_three():
    text = "a" * 60
    total = sum(len(select_shifted_positions(s, "t", 0, text)) for s in range(300))
    assert 0.28 < total / (300 * 60) < 0.39


def test_select_shifted_positions_edges():
    assert select_shifted_positions(1, "t", 0, "") == frozenset()
    assert select_shifted_positions(1, "t", 500, "abc") == frozenset()
    assert select_shifted_positions(1, "t", 0, "ABC 123 !?") == frozenset()
    assert select_shifted_positions(1, "t", -5, "a" * 10) <= frozenset(range(10))


def test_sudden_shift_activation_carries_positions_for_the_target():
    r = act(request=req(SS), match_seed=99, text_stream=STREAM, target_cursor=12,
            activation_order=2)
    assert r.shifted.target_id == "t"
    assert r.shifted.positions == select_shifted_positions(99, "t", 12, STREAM, "c", 2)
    assert act(request=req(MC), text_stream=STREAM).shifted is None


def test_shifted_after_end_keeps_only_positions_before_the_buffer_length():
    assert shifted_after_end({1, 5, 9}, 5) == frozenset({1})
    assert shifted_after_end({1, 5, 9}, 0) == frozenset()
    assert shifted_after_end({1, 5, 9}, 10) == frozenset({1, 5, 9})


# --- bookkeeping helpers -----------------------------------------------------


def test_prune_independent_expiry_and_target_keying():
    a = Effect(MC, "c", "t", 0.0, 5.0)
    b = Effect(DT, "c", "t", 0.0, 7.0)
    assert prune_expired((a, b), 5.0) == (b,)
    assert prune_expired((a, b), 7.0) == ()


def test_end_effects_on_target_and_persist_after_caster_state_change():
    a = Effect(MC, "c", "t", 0.0, 5.0)
    b = Effect(MC, "c", "u", 0.0, 5.0)
    assert end_effects_on_target((a, b), "t") == (b,)
    # caster finishing/disconnecting: effects are keyed by target, nothing removes them
    assert effect_active(a, 4.0)
    assert end_all_effects((a, b)) == ()
