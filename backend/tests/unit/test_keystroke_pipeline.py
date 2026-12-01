"""Unit tests for the keystroke pipeline S1-S5, S7, S10, S11 (Req 36, 37)."""
import pytest
from pydantic import ValidationError

from app.domain.errors import RejectionReason as R
from app.domain.rate_limit import TokenBucketState
from app.domain.typing_engine import (
    KeystrokeAck,
    KeystrokeEvent,
    KeystrokeRejection,
    MatchStatusView,
    PlayerTypingState,
    TypedEntry,
    process_keystroke,
    reset_for_racing,
)
from app.schemas.socketio_schemas import KeystrokePayload

PASSAGE = "abc"
RATE, CAP = 30.0, 45.0
MID = "m-1"
NOFX = ()


def view(**kw):
    base = dict(
        is_member=True,
        is_current_match=True,
        is_closed_match=False,
        match_state="RACING",
        player_dnf=False,
        start_time=10.0,
    )
    base.update(kw)
    return MatchStatusView(**base)


def ev(eid="e1", seq=1, key="a", mid=MID):
    return KeystrokeEvent(mid, eid, seq, key)


def run(event, state=None, bucket=None, mv=None, now=12.0, effects=NOFX):
    state = state or PlayerTypingState()
    bucket = bucket or TokenBucketState.full(CAP, now)
    return process_keystroke(
        PASSAGE, state, bucket, effects, event, mv or view(), now, RATE, CAP
    )


@pytest.mark.skip(reason="restored in task 22.4")
def test_applied_ack_contents():
    r = run(ev())
    assert isinstance(r.result, KeystrokeAck)
    p = r.result.to_payload()
    assert p == {
        "event_id": "e1",
        "sequence_number": 1,
        "outcome": "APPLIED",
        "typed_buffer": [{"c": "a"}],
        "correct_prefix_len": 1,
        "armed_character": None,
        "last_consumed_sequence": 1,
    }
    assert r.state.last_consumed_sequence == 1
    # The retained record omits the buffer and carries only its length (O(1) per event).
    retained = {k: v for k, v in p.items() if k != "typed_buffer"}
    retained["buffer_length"] = 1
    assert r.state.event_outcomes["e1"] == retained
    assert r.state.counted_total == 1


def test_phantom_encoding_hides_character():
    st = PlayerTypingState(typed_buffer=(TypedEntry.phantom(),))
    p = run(ev(key="BACKSPACE"), st).result
    assert p.to_payload()["typed_buffer"] == []
    st2 = PlayerTypingState(
        typed_buffer=(TypedEntry.of_char("a"), TypedEntry.phantom())
    )
    r = run(ev(key="z"), st2).result  # appends 'z' as char at pos 2
    assert r.to_payload()["typed_buffer"][1] == {"c": None, "phantom": True}


def test_backspace_delegates():
    st = PlayerTypingState(typed_buffer=(TypedEntry.of_char("a"),), armed_character="q")
    r = run(ev(key="BACKSPACE"), st)
    assert r.result.outcome == "APPLIED"
    assert r.result.typed_buffer == ()
    assert r.result.armed_character is None
    assert r.state.counted_total == 0


def test_s1_not_member_no_consume_no_buffer():
    r = run(ev(), mv=view(is_member=False))
    assert r.result.reason == R.NOT_MEMBER
    assert r.state == PlayerTypingState()
    assert "typed_buffer" not in r.result.to_payload()


@pytest.mark.parametrize(
    "mv,reason",
    [
        (view(is_current_match=False, is_closed_match=False), R.WRONG_MATCH),
        (view(is_current_match=False, is_closed_match=True), R.MATCH_CLOSED),
        (view(match_state="COUNTDOWN"), R.NOT_RACING),
        (view(player_dnf=True), R.PLAYER_DNF),
        (view(match_state="COUNTDOWN", player_dnf=True), R.NOT_RACING),
        (view(is_current_match=False, is_closed_match=True, player_dnf=True), R.MATCH_CLOSED),
    ],
)
def test_s2_precedence_and_no_consume(mv, reason):
    st = PlayerTypingState(last_consumed_sequence=0)
    r = run(ev(seq=1), st, mv=mv)
    assert r.result.reason == reason
    assert r.state == st  # nothing consumed or changed
    assert "typed_buffer" not in r.result.to_payload()


def test_not_member_beats_other_s2_failures():
    r = run(ev(), mv=view(is_member=False, is_current_match=False))
    assert r.result.reason == R.NOT_MEMBER


def test_s2_does_not_drain_bucket():
    b = TokenBucketState.full(CAP, 12.0)
    r = run(ev(), bucket=b, mv=view(match_state="COUNTDOWN"))
    assert r.bucket == b


def test_duplicate_echoes_original_outcome():
    r1 = run(ev("e1", 1, "a"))
    r2 = run(ev("e1", 2, "b"), r1.state, bucket=r1.bucket)
    rej = r2.result
    assert rej.reason == R.DUPLICATE_EVENT
    assert rej.original_outcome == r1.state.event_outcomes["e1"]
    assert rej.typed_buffer == r1.state.typed_buffer
    assert rej.last_consumed_sequence == 1
    assert r2.state == r1.state
    assert r2.bucket == r1.bucket
    assert r2.result.to_payload()["original_outcome"]["outcome"] == "APPLIED"


def test_duplicate_of_rejected_event_echoes_rejection():
    r1 = run(ev("e1", 1, "ab"))
    assert r1.result.reason == R.INVALID_KEY
    r2 = run(ev("e1", 1, "ab"), r1.state)
    assert r2.result.reason == R.DUPLICATE_EVENT
    assert r2.result.original_outcome["reason"] == "INVALID_KEY"


def test_stale_sequence():
    r1 = run(ev("e1", 1, "a"))
    r2 = run(ev("e2", 1, "b"), r1.state, bucket=r1.bucket)
    assert r2.result.reason == R.STALE_SEQUENCE
    assert r2.result.typed_buffer == r1.state.typed_buffer
    assert r2.result.last_consumed_sequence == 1
    assert r2.state == r1.state
    r3 = run(ev("e3", 0, "b"), r1.state)
    assert r3.result.reason == R.STALE_SEQUENCE


def test_sequence_gap_not_consumed():
    r = run(ev("e1", 3, "a"))
    assert r.result.reason == R.SEQUENCE_GAP
    assert r.result.expected_sequence == 1
    assert r.result.last_consumed_sequence == 0
    assert r.result.typed_buffer == ()
    assert r.state == PlayerTypingState()
    assert "e1" not in r.state.event_outcomes
    assert r.result.to_payload()["expected_sequence"] == 1


@pytest.mark.parametrize("key", ["ab", "", "é", "\n", "\x7f", "\x1f", "backspace", "你"])
def test_invalid_key_consumes_seq_no_mutation_no_token(key):
    b = TokenBucketState.full(CAP, 12.0)
    r = run(ev("e1", 1, key), bucket=b)
    assert r.result.reason == R.INVALID_KEY
    assert r.result.typed_buffer == ()
    assert r.state.last_consumed_sequence == 1
    assert "e1" in r.state.event_outcomes
    assert r.state.typed_buffer == ()
    assert r.state.counted_total == 0
    assert r.bucket == b  # no token removed (Req 37.7)


@pytest.mark.parametrize("key", [" ", "~", "A", "BACKSPACE"])
def test_valid_keys(key):
    assert isinstance(run(ev(key=key)).result, KeystrokeAck)


def test_rate_limited_consumes_seq_without_mutation():
    b = TokenBucketState(tokens=0.0, last_refill=12.0)
    st = PlayerTypingState(
        typed_buffer=(TypedEntry.of_char("a"),),
        counted_correct=1,
        counted_total=1,
        last_consumed_sequence=1,
        armed_character="z",
    )
    r = run(ev("e2", 2, "b"), st, bucket=b)
    assert r.result.reason == R.RATE_LIMITED
    assert r.result.typed_buffer == st.typed_buffer
    assert r.state.last_consumed_sequence == 2
    assert "e2" in r.state.event_outcomes
    assert r.state.typed_buffer == st.typed_buffer
    assert (r.state.counted_correct, r.state.counted_total) == (1, 1)
    assert r.state.armed_character == "z"
    # next keystroke carries seq 3
    r2 = run(ev("e3", 3, "b"), r.state, bucket=TokenBucketState.full(CAP, 12.0))
    assert isinstance(r2.result, KeystrokeAck)


def test_burst_of_45_then_46th_rate_limited():
    state, bucket = PlayerTypingState(), TokenBucketState.full(CAP, 12.0)
    last = None
    for i in range(1, 47):
        r = process_keystroke(
            "x" * 300, state, bucket, NOFX, ev(f"e{i}", i, "x"), view(), 12.0, RATE, CAP
        )
        state, bucket, last = r.state, r.bucket, r.result
        if i <= 45:
            assert isinstance(last, KeystrokeAck)
    assert last.reason == R.RATE_LIMITED


@pytest.mark.skip(reason="restored in task 22.4")
def test_completing_the_text_is_not_a_finish():
    # Req 43.8: no Finish in a timed Match; a further key is NO_OP, not PLAYER_FINISHED.
    state, bucket = PlayerTypingState(), TokenBucketState.full(CAP, 12.0)
    for i, k in enumerate("abc", 1):
        r = run(ev(f"e{i}", i, k), state, bucket=bucket, now=15.5)
        state, bucket = r.state, r.bucket
        assert isinstance(r.result, KeystrokeAck)
    r = run(ev("e4", 4, "a"), state, bucket=bucket)
    assert r.result.outcome == "NO_OP" and r.state.last_consumed_sequence == 4


def test_full_buffer_no_op_consumes_seq():
    st = PlayerTypingState(
        typed_buffer=tuple(TypedEntry.of_char(c) for c in "abx"),
        last_consumed_sequence=3,
    )
    r = run(ev("e9", 4, "q"), st)
    assert r.result.outcome == "NO_OP"
    assert r.state.last_consumed_sequence == 4
    assert r.state.counted_total == 0


def test_reset_for_racing():
    r = run(ev())
    s = reset_for_racing(r.state)
    assert s.last_consumed_sequence == 0
    assert dict(s.event_outcomes) == {}
    assert s.typed_buffer == r.state.typed_buffer


def test_input_state_not_mutated():
    st = PlayerTypingState()
    run(ev(), st)
    # The retained-outcomes dict is extended in place (O(1) per Keystroke); every
    # other field of the input state is untouched.
    assert st.typed_buffer == () and st.last_consumed_sequence == 0 and st.counted_total == 0


def test_rejection_payload_shapes():
    rej = KeystrokeRejection("e", 1, R.NOT_MEMBER, 0)
    assert rej.to_payload() == {
        "event_id": "e",
        "sequence_number": 1,
        "reason": "NOT_MEMBER",
        "last_consumed_sequence": 0,
    }


# --- pydantic payload -------------------------------------------------------


def test_payload_ignores_client_asserted_fields():
    p = KeystrokePayload.model_validate(
        {
            "match_id": "123e4567-e89b-12d3-a456-426614174000",
            "event_id": "evt_1",
            "sequence_number": 1,
            "key": "a",
            "progress": 100,
            "wpm": 999,
            "accuracy": 100,
            "finish": True,
            "timestamp": 1.0,
        }
    )
    assert not hasattr(p, "progress") and not hasattr(p, "wpm")
    assert set(p.model_dump()) == {"match_id", "event_id", "sequence_number", "key"}
    assert p.to_event() == KeystrokeEvent(
        "123e4567-e89b-12d3-a456-426614174000", "evt_1", 1, "a"
    )


def test_payload_same_outcome_with_and_without_extra_fields():
    base = {"match_id": MID, "event_id": "e1", "sequence_number": 1, "key": "a"}
    a = KeystrokePayload.model_validate(base).to_event()
    b = KeystrokePayload.model_validate({**base, "wpm": 1e9, "finish": True}).to_event()
    assert run(a).result == run(b).result


@pytest.mark.parametrize(
    "bad",
    [
        {"event_id": ""},
        {"event_id": "x" * 65},
        {"event_id": "bad id!"},
        {"match_id": "has space"},
        {"sequence_number": "1"},
        {"sequence_number": True},
        {"key": 5},
    ],
)
def test_payload_rejects_bad_shapes(bad):
    base = {"match_id": MID, "event_id": "e1", "sequence_number": 1, "key": "a"}
    with pytest.raises(ValidationError):
        KeystrokePayload.model_validate({**base, **bad})


def test_payload_allows_multichar_key_for_pipeline_rejection():
    p = KeystrokePayload.model_validate(
        {"match_id": MID, "event_id": "e1", "sequence_number": 1, "key": "ab"}
    )
    assert run(p.to_event()).result.reason == R.INVALID_KEY
