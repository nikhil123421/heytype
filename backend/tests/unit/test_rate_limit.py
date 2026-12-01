"""Unit tests for app.domain.rate_limit (Req 37, 40)."""

from app.domain.rate_limit import (
    FixedWindowCounterState,
    TokenBucketState,
    refill,
    try_consume,
    try_increment,
)

RATE, CAP = 30.0, 45.0


def test_full_bucket_burst_of_45_then_rejects_46th():
    s = TokenBucketState.full(CAP, 100.0)
    results = []
    for i in range(46):
        ok, s = try_consume(s, 100.0 + 0.010 * i / 45, RATE, CAP)
        results.append(ok)
    assert results[:45] == [True] * 45
    assert results[45] is False


def test_burst_after_one_second_stall_at_20_per_second():
    s = TokenBucketState.full(CAP, 0.0)
    # drain to simulate steady typing, then stall 1s and deliver 20 keys at once
    for _ in range(45):
        _, s = try_consume(s, 0.0, RATE, CAP)
    now = 1.0
    for _ in range(20):
        ok, s = try_consume(s, now, RATE, CAP)
        assert ok


def test_refill_adds_tokens_and_caps_at_capacity():
    s = TokenBucketState(tokens=0.0, last_refill=0.0)
    assert refill(s, 0.5, RATE, CAP).tokens == 15.0
    capped = refill(s, 100.0, RATE, CAP)
    assert capped.tokens == CAP and capped.last_refill == 100.0


def test_non_monotonic_now_adds_no_tokens():
    s = TokenBucketState(tokens=2.0, last_refill=10.0)
    r = refill(s, 5.0, RATE, CAP)
    assert r.tokens == 2.0 and r.last_refill == 10.0
    ok, s2 = try_consume(s, 5.0, RATE, CAP)
    assert ok and s2.tokens == 1.0 and s2.last_refill == 10.0


def test_rejection_does_not_remove_tokens_and_state_is_immutable():
    s = TokenBucketState(tokens=0.5, last_refill=0.0)
    ok, s2 = try_consume(s, 0.0, RATE, CAP)
    assert not ok and s2.tokens == 0.5
    assert s.tokens == 0.5  # original untouched


def test_float_error_does_not_reject_owed_token():
    # 0.1 + 0.2 style accumulation: tokens just under 1.0
    s = TokenBucketState(tokens=1.0 - 1e-12, last_refill=0.0)
    ok, s2 = try_consume(s, 0.0, RATE, CAP)
    assert ok and s2.tokens == 0.0


def test_refill_after_rejection_allows_next_token():
    s = TokenBucketState(tokens=0.0, last_refill=0.0)
    ok, s = try_consume(s, 0.0, RATE, CAP)
    assert not ok
    ok, s = try_consume(s, 1 / 30 + 1e-6, RATE, CAP)
    assert ok


def test_fixed_window_limit_exactly_and_reset():
    s = FixedWindowCounterState(window_start=0.0)
    for _ in range(3):
        ok, s = try_increment(s, 0.5, 1.0, 3)
        assert ok
    ok, s = try_increment(s, 0.9, 1.0, 3)
    assert not ok and s.count == 3
    ok, s = try_increment(s, 1.0, 1.0, 3)  # boundary starts a new window
    assert ok and s.window_start == 1.0 and s.count == 1


def test_fixed_window_aligned_after_long_gap():
    s = FixedWindowCounterState(window_start=0.0, count=5)
    ok, s = try_increment(s, 12.3, 5.0, 10)
    assert ok and s.window_start == 10.0 and s.count == 1


def test_fixed_window_non_monotonic_now_stays_in_current_window():
    s = FixedWindowCounterState(window_start=10.0, count=1)
    ok, s = try_increment(s, 5.0, 1.0, 1)
    assert not ok and s.window_start == 10.0 and s.count == 1


def test_fixed_window_limit_one_per_second():
    s = FixedWindowCounterState(window_start=0.0)
    ok1, s = try_increment(s, 0.0, 1.0, 1)
    ok2, s = try_increment(s, 0.5, 1.0, 1)
    ok3, s = try_increment(s, 1.5, 1.0, 1)
    assert (ok1, ok2, ok3) == (True, False, True)
