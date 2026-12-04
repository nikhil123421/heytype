"""Pipeline steps S6-S10: Double Tap, Phantom Fingers and their combination."""

import itertools

import pytest

from app.domain.errors import RejectionReason as R
from app.domain.power_engine import (
    DOUBLE_TAP_CURSE as DT,
    MIRROR_CURSE,
    SHADOW_FLICKER,
    PHANTOM_FINGERS as PF,
    Effect,
    input_effects_view,
)
from app.domain.rate_limit import TokenBucketState
from app.domain.typing_engine import (
    KeystrokeEvent,
    MatchStatusView,
    PlayerTypingState,
    TypedEntry,
    accuracy_ratio,
    correct_prefix_length,
    process_keystroke,
)

PASSAGE = "abc"
MV = MatchStatusView(True, True, False, "RACING", start_time=0.0)


def fx(power, start=0.0, expiry=100.0):
    return Effect(power, "caster", "target", start, expiry)


class Sess:
    """Feeds keystrokes through process_keystroke, one Event_Id/sequence each."""

    def __init__(self, passage=PASSAGE, state=None):
        self.passage = passage
        self.state = state or PlayerTypingState()
        self.bucket = TokenBucketState.full(1000.0, 0.0)
        self.n = 0
        self.last = None

    def press(self, key, effects=(), now=1.0):
        self.n += 1
        ev = KeystrokeEvent("m", f"e{self.n}", self.state.last_consumed_sequence + 1, key)
        r = process_keystroke(
            self.passage, self.state, self.bucket, effects, ev, MV, now, 1000.0, 1000.0
        )
        self.state, self.bucket, self.last = r.state, r.bucket, r
        return r

    def out(self, key, effects=(), now=1.0):
        r = self.press(key, effects, now)
        return r.result.outcome

    @property
    def buf(self):
        return "".join(e.char if e.kind == "char" else "#" for e in self.state.typed_buffer)

    @property
    def tally(self):
        return (self.state.counted_correct, self.state.counted_total)


# --- Double Tap only ---------------------------------------------------------


def test_dt_arm_then_register():
    s, e = Sess(), [fx(DT)]
    assert s.out("a", e) == "ARMED"
    assert s.buf == "" and s.state.armed_character == "a" and s.tally == (0, 0)
    assert s.out("a", e) == "APPLIED"
    assert s.buf == "a" and s.state.armed_character is None and s.tally == (1, 1)


def test_dt_wrong_press_without_armed_counts_incorrect():
    s, e = Sess(), [fx(DT)]
    assert s.out("x", e) == "NO_OP"
    assert s.buf == "" and s.state.armed_character is None and s.tally == (0, 1)


def test_dt_differing_char_clears_armed_and_counts_one_incorrect():
    s, e = Sess(), [fx(DT)]
    s.press("a", e)
    assert s.out("x", e) == "NO_OP"
    assert s.state.armed_character is None and s.buf == "" and s.tally == (0, 1)
    # a new attempt needs a fresh arming press
    assert s.out("a", e) == "ARMED"


def test_dt_buffer_full_noop_no_arm_not_counted():
    s = Sess(state=PlayerTypingState(typed_buffer=tuple(TypedEntry.of_char(c) for c in "abx")))
    assert s.out("a", [fx(DT)]) == "NO_OP"
    assert s.state.armed_character is None and s.tally == (0, 0)


def test_dt_backspace_single_and_clears_armed_even_if_empty():
    s, e = Sess(), [fx(DT)]
    s.press("a", e)
    assert s.out("BACKSPACE", e) == "NO_OP"
    assert s.state.armed_character is None
    s.press("a", e), s.press("a", e)
    s.press("b", e)
    assert s.state.armed_character == "b"
    assert s.out("BACKSPACE", e) == "APPLIED"
    assert s.buf == "" and s.state.armed_character is None


def test_dt_no_time_limit_between_presses():
    s, e = Sess(), [fx(DT, 0, 100)]
    s.press("a", e, now=1.0)
    assert s.out("a", e, now=90.0) == "APPLIED"


def test_dt_rejections_leave_armed_unchanged_and_do_not_pair():
    s, e = Sess(), [fx(DT)]
    s.press("a", e)
    before = s.state
    # duplicate event id
    ev = KeystrokeEvent("m", "e1", 2, "a")
    r = process_keystroke(PASSAGE, s.state, s.bucket, e, ev, MV, 1.0, 1000.0, 1000.0)
    assert r.result.reason == R.DUPLICATE_EVENT and r.state == before
    # stale and gap
    for seq, reason in ((1, R.STALE_SEQUENCE), (5, R.SEQUENCE_GAP)):
        ev = KeystrokeEvent("m", f"n{seq}", seq, "a")
        r = process_keystroke(PASSAGE, s.state, s.bucket, e, ev, MV, 1.0, 1000.0, 1000.0)
        assert r.result.reason == reason and r.state.armed_character == "a"
    # rate limited: consumed sequence but armed unchanged, buffer unchanged
    empty = TokenBucketState(tokens=0.0, last_refill=1.0)
    ev = KeystrokeEvent("m", "rl", 2, "a")
    r = process_keystroke(PASSAGE, s.state, empty, e, ev, MV, 1.0, 1000.0, 1000.0)
    assert r.result.reason == R.RATE_LIMITED
    assert r.state.armed_character == "a" and r.state.typed_buffer == ()
    assert r.state.counted_total == 0


def test_dt_expiry_clears_armed_without_appending():
    s = Sess()
    s.press("a", [fx(DT, 0, 5)], now=1.0)
    assert s.state.armed_character == "a"
    # expired at 5.0 (end-exclusive): next press is normal typing
    assert s.out("a", [fx(DT, 0, 5)], now=5.0) == "APPLIED"
    assert s.buf == "a" and s.tally == (1, 1) and s.state.armed_character is None


def test_dt_expiry_clear_even_with_nonmatching_next_key():
    s = Sess()
    s.press("a", [fx(DT, 0, 5)], now=1.0)
    s.press("x", [], now=6.0)
    assert s.buf == "x" and s.state.armed_character is None


# --- Phantom Fingers only ----------------------------------------------------


def test_pf_appends_placeholder_never_counted_never_progress():
    s, e = Sess(), [fx(PF)]
    assert s.out("a", e) == "APPLIED"  # even the *correct* char
    assert s.buf == "#" and s.tally == (0, 0)
    assert correct_prefix_length(s.state.typed_buffer, PASSAGE) == 0
    assert s.state.peak_progress == 0.0
    assert s.last.result.to_payload()["typed_buffer"] == [{"c": None, "phantom": True}]


def test_pf_buffer_full_noop():
    s = Sess(state=PlayerTypingState(typed_buffer=tuple(TypedEntry.of_char(c) for c in "abx")))
    assert s.out("a", [fx(PF)]) == "NO_OP"
    assert s.buf == "abx"


def test_pf_after_existing_mistake_and_backspace_one_each():
    s = Sess()
    s.press("x")
    s.press("q", [fx(PF)])
    s.press("q", [fx(PF)])
    assert s.buf == "x##"
    assert s.tally == (0, 1)
    s.press("BACKSPACE", [fx(PF)])
    assert s.buf == "x#"


def test_pf_expiry_keeps_placeholders_then_normal_rules():
    s = Sess()
    s.press("a", [fx(PF, 0, 5)], now=1.0)
    assert s.buf == "#"
    assert s.out("b", [fx(PF, 0, 5)], now=6.0) == "APPLIED"
    assert s.buf == "#b" and s.tally == (1, 1)  # counted: normal rules again


def test_prefix_blocked_by_placeholders_until_backspaced():
    s = Sess()
    s.press("a")
    s.press("b", [fx(PF)])
    s.press("c")
    assert s.buf == "a#c" and s.state.correct_prefix_len == 1
    s.press("BACKSPACE")
    s.press("BACKSPACE")
    s.press("b")
    s.press("c")
    assert s.buf == "abc" and s.state.correct_prefix_len == 3


def test_full_buffer_with_placeholder_has_short_prefix():
    s = Sess()
    s.press("a")
    s.press("b")
    r = s.press("c", [fx(PF)])
    assert s.buf == "ab#" and s.state.correct_prefix_len == 2


# --- DT + PF ------------------------------------------------------------------


def test_dtpf_any_char_arms_and_nothing_counted():
    s, e = Sess(), [fx(DT), fx(PF)]
    assert s.out("z", e) == "ARMED"
    assert s.state.armed_character == "z" and s.buf == "" and s.tally == (0, 0)


def test_dtpf_second_distinct_press_appends_one_placeholder():
    s, e = Sess(), [fx(DT), fx(PF)]
    s.press("z", e)
    assert s.out("z", e) == "APPLIED"
    assert s.buf == "#" and s.state.armed_character is None and s.tally == (0, 0)


def test_dtpf_differing_char_replaces_armed():
    s, e = Sess(), [fx(DT), fx(PF)]
    s.press("z", e)
    assert s.out("y", e) == "ARMED"
    assert s.state.armed_character == "y" and s.buf == ""
    assert s.out("y", e) == "APPLIED" and s.buf == "#"


def test_dtpf_buffer_full_noop():
    s = Sess(state=PlayerTypingState(typed_buffer=tuple(TypedEntry.of_char(c) for c in "abx")))
    assert s.out("a", [fx(DT), fx(PF)]) == "NO_OP"
    assert s.state.armed_character is None and s.buf == "abx"


def test_dtpf_backspace_clears_armed():
    s, e = Sess(), [fx(DT), fx(PF)]
    s.press("z", e)
    s.press("BACKSPACE", e)
    assert s.state.armed_character is None


# --- transitions ---------------------------------------------------------------


def test_pf_expires_while_dt_remains_clears_armed_keeps_placeholders():
    s = Sess()
    both = [fx(DT, 0, 100), fx(PF, 0, 5)]
    s.press("z", both, now=1.0)
    s.press("z", both, now=1.5)  # placeholder
    s.press("q", both, now=2.0)  # arms q
    assert s.state.armed_character == "q"
    only_dt = [fx(DT, 0, 100), fx(PF, 0, 5)]
    # at t=6 PF expired: armed 'q' cleared, then DT-only rules (expected 'b', no armed)
    assert s.out("q", only_dt, now=6.0) == "NO_OP"
    assert s.buf == "#" and s.state.armed_character is None and s.tally == (0, 1)


def test_dt_starts_while_pf_active_has_no_armed():
    s = Sess()
    s.press("a", [fx(PF, 0, 100)], now=1.0)
    assert s.buf == "#"
    e = [fx(PF, 0, 100), fx(DT, 2, 100)]
    assert s.out("a", e, now=3.0) == "ARMED"  # DT+PF arming: first press arms
    assert s.out("a", e, now=3.1) == "APPLIED"
    assert s.buf == "##"


def test_pf_starts_while_dt_armed_keeps_armed():
    s = Sess()
    s.press("a", [fx(DT)], now=1.0)
    assert s.state.armed_character == "a"
    e = [fx(DT), fx(PF, 2, 100)]
    assert s.out("a", e, now=3.0) == "APPLIED"  # second press under DT+PF
    assert s.buf == "#" and s.tally == (0, 0)


def test_dt_expires_while_pf_remains_clears_armed():
    s = Sess()
    e = [fx(DT, 0, 5), fx(PF, 0, 100)]
    s.press("z", e, now=1.0)
    assert s.state.armed_character == "z"
    s.press("z", [fx(PF, 0, 100)], now=6.0)
    assert s.buf == "#" and s.state.armed_character is None


# --- MIRROR/SHADOW neutrality, Req 45.25 (all 11 matrix rows) ------------------------------------

INPUT = [DT, PF]
ROWS = [
    c
    for n in range(2, 5)
    for c in itertools.combinations([MIRROR_CURSE, DT, SHADOW_FLICKER, PF], n)
]


def test_matrix_has_11_rows():
    assert len(ROWS) == 11


@pytest.mark.parametrize("row", ROWS)
def test_matrix_row_same_as_without_mirror_shadow(row):
    keys = ["a", "a", "x", "x", "b", "BACKSPACE", "b", "b", "z", "z", "c", "c"]
    full = [fx(p) for p in row]
    reduced = [fx(p) for p in row if p in INPUT]
    a, b = Sess(), Sess()
    for k in keys:
        ra, rb = a.press(k, full), b.press(k, reduced)
        assert ra.result.to_payload() == rb.result.to_payload()
    assert a.state == b.state


def test_mirror_shadow_alone_are_normal_typing():
    s = Sess()
    e = [fx(MIRROR_CURSE), fx(SHADOW_FLICKER)]
    assert s.out("a", e) == "APPLIED" and s.tally == (1, 1)
    assert s.state.armed_character is None


def test_input_effects_view_ignores_mirror_shadow_and_judges_independently():
    v = input_effects_view([fx(MIRROR_CURSE), fx(SHADOW_FLICKER)], 1.0)
    assert not v.double_tap_active and not v.phantom_fingers_active
    es = [fx(DT, 0, 5), fx(PF, 3, 10)]
    assert input_effects_view(es, 2.0).double_tap_active
    assert not input_effects_view(es, 2.0).phantom_fingers_active
    v = input_effects_view(es, 4.0)
    assert v.double_tap_active and v.phantom_fingers_active
    v = input_effects_view(es, 5.0)
    assert not v.double_tap_active and v.phantom_fingers_active


def test_keystroke_sent_before_expiry_dequeued_after_is_normal():
    s = Sess()
    assert s.out("a", [fx(PF, 0, 5)], now=5.0) == "APPLIED"
    assert s.buf == "a"


def test_accuracy_unaffected_by_placeholders_and_armed():
    s = Sess()
    s.press("a")
    s.press("q", [fx(PF)])
    s.press("c", [fx(DT)])  # arm (buffer is "a#", expected 'c')
    assert accuracy_ratio(*s.tally) == 1.0
