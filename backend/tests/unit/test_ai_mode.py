"""vs-AI mode: bot timing/typo planning, reward table and cap separation (pure logic)."""

from __future__ import annotations

import random
import statistics

import pytest

from app.config import GameConfig
from app.domain import ai, economy, typing_engine


def test_bot_identity():
    bid = ai.make_bot_id("HARD")
    assert bid.startswith("ai-hard-") and ai.is_bot_id(bid)
    assert not ai.is_bot_id("0b9f6a1e-0000-0000-0000-000000000000")
    assert ai.bot_username("EASY") == "THE MACHINE \u00b7 EASY"


@pytest.mark.parametrize("diff,wpm", [("EASY", 30), ("MEDIUM", 50), ("HARD", 75)])
def test_net_wpm_matches_target(diff, wpm):
    profile = ai.PROFILES[diff]
    # typos cost two extra keystrokes each: net chars/s = keys/s / (1 + 2 * typo_rate)
    net_cps = 1 / ai.mean_keystroke_interval(profile) / (1 + 2 * profile.typo_rate)
    assert net_cps * 60 / 5 == pytest.approx(wpm)


def test_keystroke_delay_jitter_within_15_percent():
    profile = ai.PROFILES["MEDIUM"]
    rng = random.Random(1)
    mean = ai.mean_keystroke_interval(profile)
    delays = [ai.next_keystroke_delay(profile, rng) for _ in range(2000)]
    assert min(delays) >= mean * 0.85 - 1e-9 and max(delays) <= mean * 1.15 + 1e-9
    assert statistics.mean(delays) == pytest.approx(mean, rel=0.02)


def test_curse_schedule():
    rng = random.Random(2)
    assert ai.next_curse_delay(ai.PROFILES["EASY"], rng) is None
    for diff, base in (("MEDIUM", 35.0), ("HARD", 25.0)):
        d = ai.next_curse_delay(ai.PROFILES[diff], rng)
        assert base * 0.85 <= d <= base * 1.15


def test_typo_rate_and_correction():
    passage = "the quick brown fox " * 50
    rng = random.Random(3)
    typos = 0
    n = 5000
    for i in range(n):
        pos = i % len(passage)
        k = ai.choose_key(passage, pos, pos, None, frozenset(), rng, 0.03)
        if k != typing_engine.expected_char(passage, pos):
            typos += 1
            assert k != typing_engine.BACKSPACE_KEY
    assert 0.015 < typos / n < 0.045
    # a mistake in the buffer is always followed by a Backspace
    assert ai.choose_key(passage, 5, 4, None, frozenset(), rng, 0.5) == typing_engine.BACKSPACE_KEY
    # a pending Double Tap pair repeats the armed character
    assert ai.choose_key(passage, 5, 5, "q", frozenset(), rng, 0.0) == "q"
    # finished text
    assert ai.choose_key("ab", 2, 2, None, frozenset(), rng, 0.0) is None


def test_wrong_key_differs():
    rng = random.Random(4)
    for c in "abcxyz ,.E":
        assert ai.wrong_key(c, rng) != c


def test_ai_reward_table_defaults():
    t = GameConfig.defaults().reward_table
    expected = {"EASY": (3, 8, 3), "MEDIUM": (5, 15, 5), "HARD": (8, 25, 8)}
    for diff, (p, w, a) in expected.items():
        assert economy.reward_amount(t, "participation", "AI", diff) == p
        assert economy.reward_amount(t, "win", "AI", diff) == w
        assert economy.reward_amount(t, "accuracy_bonus", "AI", diff) == a
    assert economy.reward_amount(t, "win") == 120
    assert (t["starting_balance"], t["participation"], t["accuracy_bonus"]) == (300, 40, 40)


def test_cap_separation():
    t = GameConfig.defaults().reward_table
    assert economy.reward_cap_for(t, "MULTIPLAYER") == 600
    assert economy.reward_cap_for(t, "AI") == 75
    # AI payouts are capped by the AI cap only, regardless of multiplayer payouts
    out = economy.apply_caps_in_order({"participation": 8, "win": 25, "accuracy_bonus": 8}, 70, 75)
    assert [(c.granted, c.capped) for c in out] == [(5, True), (0, True), (0, True)]
    out = economy.apply_caps_in_order({"participation": 40, "win": 120}, 0, 600)
    assert all(not c.capped for c in out)
