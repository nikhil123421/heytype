"""Compact ack, buffer digest and timed-path performance (Req 43.8, 43.19)."""
import time

import pytest

from app.domain.rate_limit import TokenBucketState
from app.domain.typing_engine import (
    KeystrokeEvent,
    MatchStatusView,
    PlayerTypingState,
    TypedEntry,
    buffer_digest,
    ensure_crc,
    digest_of_state,
    net_wpm,
    process_keystroke,
)


def entries(s):
    return tuple(TypedEntry.of_char(c) for c in s)


@pytest.mark.parametrize(
    "text,digest",
    [("123456789", "cbf43926"), ("abc", "352441c2"), ("a", "e8b7be43"), ("", "00000000")],
)
def test_digest_vectors(text, digest):
    assert buffer_digest(entries(text)) == digest
    assert digest_of_state(ensure_crc(PlayerTypingState(typed_buffer=entries(text)))) == digest


def test_phantom_is_zero_byte():
    import zlib

    assert buffer_digest((TypedEntry.of_char("a"), TypedEntry.phantom())) == f"{zlib.crc32(b'a' + bytes(1)):08x}"


def test_net_wpm():
    assert net_wpm(100, 60) == 20.0
    assert net_wpm(10, 0) == 0.0


VIEW = MatchStatusView(True, True, False, "RACING", start_time=0.0)


def step(passage, state, bucket, i, key, seq=None, now=1.0, rate=1e9, cap=1e9):
    return process_keystroke(
        passage, state, bucket, (), KeystrokeEvent("m", f"e{i}", i, key), VIEW,
        now, rate, cap, room_queue_sequence=seq if seq is not None else i,
    )


def test_compact_ack_tail_digest_and_incremental_state():
    passage = "x" * 100
    state, bucket = PlayerTypingState(), TokenBucketState.full(1e9, 0.0)
    for i in range(1, 71):
        r = step(passage, state, bucket, i, "x")
        state, bucket = r.state, r.bucket
    p = r.result.to_payload(compact=True)
    assert "typed_buffer" not in p
    assert p["buffer_length"] == 70 and len(p["tail"]) == 64
    assert p["buffer_digest"] == buffer_digest(state.typed_buffer)
    assert state.correct_prefix_len == 70 and state.last_progress_seq == 70


def test_mistake_stops_prefix_and_backspace_restores_progress_marks():
    state, bucket = PlayerTypingState(), TokenBucketState.full(1e9, 0.0)
    keys = ["a", "z", "c"]
    for i, k in enumerate(keys, 1):
        r = step("abc", state, bucket, i, k, now=float(i))
        state, bucket = r.state, r.bucket
    assert state.correct_prefix_len == 1 and state.last_progress_seq == 1
    r = step("abc", state, bucket, 4, "BACKSPACE", now=4.0)
    r = step("abc", r.state, r.bucket, 5, "BACKSPACE", now=5.0)
    assert r.state.correct_prefix_len == 1 and r.state.last_progress_seq == 1
    r = step("abc", r.state, r.bucket, 6, "BACKSPACE", now=6.0)
    assert r.state.correct_prefix_len == 0
    assert r.result.to_payload(compact=True)["buffer_digest"] == "00000000"
    r = step("abc", r.state, r.bucket, 7, "a", seq=99, now=7.0)
    assert r.state.last_progress_seq == 99 and r.state.last_progress_elapsed == 7.0


def test_rejection_carries_compact_buffer_and_duplicate_only_length():
    state, bucket = PlayerTypingState(), TokenBucketState.full(1e9, 0.0)
    r = step("abc", state, bucket, 1, "a")
    dup = step("abc", r.state, r.bucket, 1, "b")
    p = dup.result.to_payload(compact=True)
    assert p["reason"] == "DUPLICATE_EVENT"
    assert p["buffer_length"] == 1 and p["buffer_digest"] == buffer_digest(entries("a"))
    assert p["original_outcome"]["buffer_length"] == 1
    assert "tail" not in p["original_outcome"]


def test_benchmark_4000_keystrokes():
    # process_keystroke imports power_engine lazily (it imports this module), and that
    # first import pulls in config/pydantic-settings (over 1 s on a cold machine). The
    # server pays it once at startup, so load it before timing the steady state.
    import app.domain.power_engine  # noqa: F401

    passage = ("the quick brown fox " * 210)[:4000]
    state, bucket = PlayerTypingState(), TokenBucketState.full(1e9, 0.0)
    t0 = time.perf_counter()
    for i, c in enumerate(passage, 1):
        r = step(passage, state, bucket, i, c)
        state, bucket = r.state, r.bucket
        r.result.to_payload(compact=True)
    assert time.perf_counter() - t0 < 1.0
    assert state.correct_prefix_len == 4000
    assert r.result.to_payload(compact=True)["buffer_digest"] == buffer_digest(state.typed_buffer)
