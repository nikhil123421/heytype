import pytest

from app.domain.errors import ActivationRejectionReason as R
from app.domain.power_engine import (
    DEFAULT_DURATIONS, ActivationFailure, ActivationRequest, ActivationSuccess,
    CasterStatusView, Effect, MatchStatusView, TargetView, activate_power,
    effect_active, end_all_effects, end_effects_on_target, prune_expired,
    validate_activation,
)

OK_MATCH = MatchStatusView(True, False, "RACING")


def req(power="FLIP_CURSE", rid="req-00000001"):
    return ActivationRequest("m1", rid, power, "t")


def act(**kw):
    args = dict(request=req(), caster_id="c", caster_room_membership=True,
                match_view=OK_MATCH, seen_outcomes={}, rate_limiter_ok=True,
                caster_status=CasterStatusView(), target_view=TargetView(),
                last_success_at=None, charge_count=1, effects=(), now=100.0)
    args.update(kw)
    return activate_power(**args)


def test_effect_active_boundaries():
    e = Effect("FLIP_CURSE", "c", "t", 10.0, 15.0)
    assert not effect_active(e, 9.999)
    assert effect_active(e, 10.0)
    assert effect_active(e, 14.999)
    assert not effect_active(e, 15.0)


@pytest.mark.parametrize("power,dur", [("FLIP_CURSE", 5), ("DOUBLE_TAP_CURSE", 7),
                                       ("FOG_OF_FEAR", 5), ("PHANTOM_FINGERS", 5)])
def test_success_and_durations(power, dur):
    r = act(request=req(power), charge_count=3, now=50.0)
    assert isinstance(r, ActivationSuccess)
    assert r.effect == Effect(power, "c", "t", 50.0, 50.0 + dur)
    assert r.caster_last_activation_at == 50.0
    assert r.charges_after == 2
    assert DEFAULT_DURATIONS[power] == dur


def test_caster_from_channel_not_payload():
    r = act(caster_id="bound")
    assert r.effect.caster_id == "bound"


@pytest.mark.parametrize("kw,reason", [
    (dict(caster_room_membership=False), R.NOT_MEMBER),
    (dict(match_view=MatchStatusView(False, True, "FINISHED")), R.MATCH_CLOSED),
    (dict(match_view=MatchStatusView(False, False, "RACING")), R.WRONG_MATCH),
    (dict(seen_outcomes={"req-00000001": "orig"}), R.DUPLICATE_REQUEST),
    (dict(rate_limiter_ok=False), R.RATE_LIMITED),
    (dict(request=req("BOGUS")), R.INVALID_POWER),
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
    (dict(effects=(Effect("FLIP_CURSE", "x", "t", 99.0, 104.0),)), R.ALREADY_ACTIVE),
])
def test_each_rejection(kw, reason):
    r = act(**kw)
    assert isinstance(r, ActivationFailure) and r.reason is reason


def test_duplicate_returns_original_outcome():
    r = act(seen_outcomes={"req-00000001": "orig"})
    assert r.original_outcome == "orig"


def test_precedence_first_failing_wins():
    # all checks fail; peel them off in (a)-(k) order
    kw = dict(
        caster_room_membership=False,
        match_view=MatchStatusView(False, True, "COUNTDOWN"),
        seen_outcomes={"req-00000001": 1},
        rate_limiter_ok=False,
        request=req("BOGUS"),
        caster_status=CasterStatusView(finished=True, dnf=True),
        target_view=TargetView(is_self=True, finished=True),
        last_success_at=99.0,
        charge_count=0,
    )
    steps = [
        ("caster_room_membership", True, R.NOT_MEMBER),
        ("match_view", MatchStatusView(True, False, "COUNTDOWN"), R.MATCH_CLOSED),
        ("seen_outcomes", {}, R.WRONG_MATCH),  # placeholder replaced below
    ]
    assert act(**kw).reason is R.NOT_MEMBER
    kw["caster_room_membership"] = True
    assert act(**kw).reason is R.MATCH_CLOSED
    kw["match_view"] = MatchStatusView(True, False, "COUNTDOWN")
    assert act(**kw).reason is R.DUPLICATE_REQUEST
    kw["seen_outcomes"] = {}
    assert act(**kw).reason is R.RATE_LIMITED
    kw["rate_limiter_ok"] = True
    assert act(**kw).reason is R.INVALID_POWER
    kw["request"] = req()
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
    kw["effects"] = (Effect("FLIP_CURSE", "x", "t", 99.0, 104.0),)
    assert act(**kw).reason is R.ALREADY_ACTIVE
    kw["effects"] = ()
    assert isinstance(act(**kw), ActivationSuccess)


def test_cooldown_from_last_success_and_not_started_by_rejection():
    assert act(last_success_at=95.0).ok  # exactly 5 s elapsed
    assert act(last_success_at=95.1).reason is R.COOLDOWN
    # a rejected attempt returns no new timestamp; caller's last_success_at is unchanged
    fail = act(charge_count=0)
    assert not fail.ok and not hasattr(fail, "caster_last_activation_at")
    # cooldown applies across powers
    assert act(request=req("FOG_OF_FEAR"), last_success_at=98.0).reason is R.COOLDOWN


def test_different_powers_overlap_and_expired_same_power_does_not_block():
    other = (Effect("FOG_OF_FEAR", "x", "t", 99.0, 104.0),)
    assert act(effects=other).ok
    expired = (Effect("FLIP_CURSE", "x", "t", 90.0, 100.0),)  # expiry == now: expired
    assert act(effects=expired).ok
    # same power on a different target does not block
    assert act(effects=(Effect("FLIP_CURSE", "x", "u", 99.0, 104.0),)).ok


def test_no_mutation_on_failure():
    effects = (Effect("FLIP_CURSE", "x", "t", 99.0, 104.0),)
    seen = {"a": 1}
    r = act(effects=effects, seen_outcomes=seen)
    assert r.reason is R.ALREADY_ACTIVE
    assert effects == (Effect("FLIP_CURSE", "x", "t", 99.0, 104.0),)
    assert seen == {"a": 1}


def test_validate_activation_direct_none_on_success():
    assert validate_activation(req(), True, OK_MATCH, frozenset(), True,
                               CasterStatusView(), TargetView(), True, 1, False) is None


def test_prune_independent_expiry_and_target_keying():
    a = Effect("FLIP_CURSE", "c", "t", 0.0, 5.0)
    b = Effect("DOUBLE_TAP_CURSE", "c", "t", 0.0, 7.0)
    assert prune_expired((a, b), 5.0) == (b,)
    assert prune_expired((a, b), 7.0) == ()


def test_end_effects_on_target_and_persist_after_caster_state_change():
    a = Effect("FLIP_CURSE", "c", "t", 0.0, 5.0)
    b = Effect("FLIP_CURSE", "c", "u", 0.0, 5.0)
    assert end_effects_on_target((a, b), "t") == (b,)
    # caster finishing/disconnecting: effects are keyed by target, nothing removes them
    assert effect_active(a, 4.0)
    assert end_all_effects((a, b)) == ()
