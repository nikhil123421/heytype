from app.config import GameConfig
from app.domain.economy import (
    TimedMatchResultView,
    TimedPlayerResult,
    apply_caps_in_order,
    compute_timed_entitlements,
    meets_min_score,
)

TABLE = GameConfig.defaults().reward_table


def T(pid, chars=200, cc=100, ct=100, result="FINISHED", present=True):
    return TimedPlayerResult(pid, chars, cc, ct, result, present)


def ents(players, winner=None, **kw):
    out = compute_timed_entitlements(TimedMatchResultView(players), winner, TABLE, **kw)
    return {(e.player_id, e.reward_type): e.requested_amount for e in out}


def test_threshold_boundary_99_vs_100_chars():
    assert not meets_min_score(99, 120, 10)
    assert meets_min_score(100, 120, 10)
    assert ents([T("a", 99)], "a") == {}
    assert ("a", "participation") in ents([T("a", 100)], "a")


def test_full_rewards_for_winner():
    r = ents([T("a", 300), T("b", 200, 90, 100)], "a")
    assert r == {
        ("a", "participation"): 40, ("a", "win"): 120, ("a", "accuracy_bonus"): 40,
        ("b", "participation"): 40,
    }


def test_accuracy_boundary_exact():
    assert ("a", "accuracy_bonus") in ents([T("a", cc=95, ct=100)])
    assert ("a", "accuracy_bonus") not in ents([T("a", cc=9499, ct=10000)])
    assert ("a", "accuracy_bonus") in ents([T("a", cc=19, ct=20)])
    assert ("a", "accuracy_bonus") in ents([T("a", cc=0, ct=0)])


def test_dnf_excluded_even_as_winner():
    r = ents([T("a", 500, result="DNF"), T("b", 100)], "a")
    assert r == {("b", "participation"): 40, ("b", "accuracy_bonus"): 40}


def test_nobody_reaches_threshold_nothing():
    assert ents([T("a", 50), T("b", 10)], "a") == {}


def test_no_winner_passed_no_win():
    assert not any(k[1] == "win" for k in ents([T("a"), T("b")]))


def test_winner_below_threshold_gets_no_win():
    r = ents([T("a", 50), T("b", 150)], "a")
    assert r == {("b", "participation"): 40, ("b", "accuracy_bonus"): 40}


def test_configurable_min_wpm_and_duration():
    assert ents([T("a", 50)], match_duration_s=60, reward_min_wpm=10) != {}
    assert ents([T("a", 49)], match_duration_s=60, reward_min_wpm=10) == {}


def test_cap_ordering_unchanged():
    out = apply_caps_in_order({"participation": 10, "win": 25, "accuracy_bonus": 15}, 90, 100)
    assert [(c.reward_type, c.granted, c.capped) for c in out] == [
        ("participation", 10, False), ("win", 0, True), ("accuracy_bonus", 0, True)]


def test_early_exit_forfeit_awards_opponent_even_below_min_wpm():
    # Opponent ("a") exited early (DNF); staying player ("b") typed < 100 chars (0 or 10)
    r = ents([T("a", 50, result="DNF"), T("b", 10, cc=10, ct=10)], "b")
    assert r == {("b", "participation"): 40, ("b", "win"): 120, ("b", "accuracy_bonus"): 40}
    # Cross-account-type (registered vs guest) via has_dnf=True
    out = compute_timed_entitlements(
        TimedMatchResultView([T("b", 0, cc=0, ct=0)], has_dnf=True),
        "b",
        TABLE,
    )
    assert {(e.player_id, e.reward_type): e.requested_amount for e in out} == {
        ("b", "participation"): 40,
        ("b", "win"): 120,
        ("b", "accuracy_bonus"): 40,
    }
