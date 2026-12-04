"""Unit tests for the Requirement 45 typing mechanics (tasks 37.1, 37.2, 37.5)."""

from __future__ import annotations

from app.domain.power_engine import (
    ADRENALINE_RUSH,
    BACKSPACE_BAN,
    BLOOD_TAX,
    DOUBLE_TAP_CURSE,
    PHANTOM_FINGERS,
    SUDDEN_SHIFT,
    Effect,
)
from app.domain.rate_limit import TokenBucketState
from app.domain.typing_engine import (
    BACKSPACE_KEY,
    KeystrokeEvent,
    MatchStatusView,
    PlayerTypingState,
    QWERTY_ADJACENT,
    TypedEntry,
    apply_adrenaline_correction,
    blood_tax_length,
    buffer_digest,
    correct_prefix_length,
    expected_char,
    process_keystroke,
    qwerty_adjacent,
)

MV = MatchStatusView(True, True, False, "RACING")
PASSAGE = "hello big world again"


def fx(power, start=0.0, end=100.0):
    return Effect(power, "caster", "target", start, end)


class Rig:
    def __init__(self, effects=(), passage=PASSAGE, shifted=frozenset()):
        self.passage, self.effects, self.shifted = passage, list(effects), frozenset(shifted)
        self.state = PlayerTypingState()
        self.bucket = TokenBucketState.full(1e9, 1.0)
        self.n = 0

    def press(self, key, now=1.0):
        self.n += 1
        ev = KeystrokeEvent("m", f"e{self.n}", self.state.last_consumed_sequence + 1, key)
        r = process_keystroke(
            self.passage, self.state, self.bucket, self.effects, ev, MV, now, 1e9, 1e9,
            shifted_positions=self.shifted,
        )
        self.state, self.bucket, self.shifted = r.state, r.bucket, r.shifted_positions
        return r.result

    def type(self, text, now=1.0):
        return [self.press(c, now) for c in text]

    @property
    def text(self):
        return "".join(e.char or "?" for e in self.state.typed_buffer)


def compact(ack):
    return ack.to_payload(compact=True)


def assert_digest_consistent(rig, ack):
    p = compact(ack)
    assert p["buffer_length"] == len(rig.state.typed_buffer)
    assert p["buffer_digest"] == buffer_digest(rig.state.typed_buffer)
    assert len(p["tail"]) == min(64, p["buffer_length"])


# --- QWERTY adjacency ------------------------------------------------------


def test_qwerty_adjacency_geometry():
    assert qwerty_adjacent("f", "g") and qwerty_adjacent("g", "f")
    assert qwerty_adjacent("q", "a") and not qwerty_adjacent("q", "s")
    assert qwerty_adjacent("a", "z") and qwerty_adjacent("a", "w") and qwerty_adjacent("a", "s")
    assert qwerty_adjacent("s", "z") and qwerty_adjacent("s", "x")  # offset 0.25 vs 0.75: 0.5 / 0.5
    assert not qwerty_adjacent("a", "x")  # 0.25 vs 1.75 apart
    assert qwerty_adjacent("l", "p") and qwerty_adjacent("l", "o") and not qwerty_adjacent("l", "i")
    assert not qwerty_adjacent("a", "a") and qwerty_adjacent("F", "g")
    assert not qwerty_adjacent("a", "1") and not qwerty_adjacent(" ", "a")
    for a, near in QWERTY_ADJACENT.items():
        for b in near:
            assert a in QWERTY_ADJACENT[b]  # symmetric


def test_adrenaline_correction_function():
    assert apply_adrenaline_correction("H", "h", True) == "h"  # case mismatch
    assert apply_adrenaline_correction("j", "h", True) == "h"  # adjacent
    assert apply_adrenaline_correction("p", "h", True) == "p"  # not adjacent
    assert apply_adrenaline_correction("j", "h", False) == "j"
    assert apply_adrenaline_correction("j", None, True) == "j"
    assert apply_adrenaline_correction("h", "h", True) == "h"


# --- Sudden Shift ----------------------------------------------------------


def test_expected_char_and_prefix_with_shift():
    assert expected_char("abc", 1, {1}) == "B" and expected_char("abc", 0, {1}) == "a"
    buf = tuple(TypedEntry.of_char(c) for c in "aBc")
    assert correct_prefix_length(buf, "abc", {1}) == 3
    assert correct_prefix_length(buf, "abc") == 1


def test_sudden_shift_expects_uppercase_while_active():
    rig = Rig([fx(SUDDEN_SHIFT)], shifted={1, 7})
    rig.type("hE")
    assert rig.state.correct_prefix_len == 2 and rig.state.counted_correct == 2
    rig2 = Rig([fx(SUDDEN_SHIFT)], shifted={1})
    rig2.type("he")  # lowercase at a shifted position is a mistake
    assert rig2.state.correct_prefix_len == 1
    assert (rig2.state.counted_correct, rig2.state.counted_total) == (1, 2)


def test_sudden_shift_expiry_drops_untyped_positions_keeps_typed():
    rig = Rig([fx(SUDDEN_SHIFT, 0.0, 5.0)], shifted={1, 7})
    rig.type("hE", now=1.0)
    assert rig.shifted == {1, 7}  # active: untouched
    rig.press("l", now=6.0)  # after expiry: position 7 dropped, 1 kept (typed)
    assert rig.shifted == {1}
    assert expected_char(PASSAGE, 7, rig.shifted) == "i"
    rig.press(BACKSPACE_KEY, now=6.0)
    rig.press(BACKSPACE_KEY, now=6.0)  # removes position 1: dropped
    assert rig.shifted == frozenset()
    rig.press("e", now=6.0)
    assert rig.state.correct_prefix_len == 2


def test_sudden_shift_with_double_tap_arms_uppercase():
    rig = Rig([fx(SUDDEN_SHIFT), fx(DOUBLE_TAP_CURSE)], shifted={0})
    a = rig.press("H")
    assert a.outcome == "ARMED" and rig.state.armed_character == "H"
    a = rig.press("H")
    assert a.outcome == "APPLIED" and rig.state.correct_prefix_len == 1


def test_sudden_shift_with_phantom_fingers_skips_comparison():
    rig = Rig([fx(SUDDEN_SHIFT), fx(PHANTOM_FINGERS)], shifted={0})
    rig.type("hh")
    assert [e.kind for e in rig.state.typed_buffer] == ["phantom", "phantom"]
    assert rig.shifted == {0}  # retained while the effect is active
    assert rig.state.counted_total == 0


# --- Backspace Ban ---------------------------------------------------------


def test_backspace_ban_is_a_noop_that_consumes_sequence():
    rig = Rig([fx(BACKSPACE_BAN)])
    rig.type("hex")
    before = rig.state
    ack = rig.press(BACKSPACE_KEY)
    assert ack.outcome == "NO_OP" and ack.last_consumed_sequence == 4
    assert rig.state.typed_buffer == before.typed_buffer
    assert rig.state.last_consumed_sequence == before.last_consumed_sequence + 1
    assert (rig.state.counted_correct, rig.state.counted_total) == (2, 3)
    assert rig.state.correct_prefix_len == before.correct_prefix_len
    assert_digest_consistent(rig, ack)
    assert compact(ack)["buffer_digest"] == buffer_digest(before.typed_buffer)


def test_backspace_ban_keeps_armed_character_with_double_tap():
    rig = Rig([fx(BACKSPACE_BAN), fx(DOUBLE_TAP_CURSE)])
    rig.press("h")
    assert rig.state.armed_character == "h"
    assert rig.press(BACKSPACE_KEY).outcome == "NO_OP"
    assert rig.state.armed_character == "h"


def test_backspace_ban_keeps_phantoms_and_expires():
    rig = Rig([fx(BACKSPACE_BAN, 0.0, 5.0), fx(PHANTOM_FINGERS, 0.0, 100.0)])
    rig.type("ab")
    rig.press(BACKSPACE_KEY, now=2.0)
    assert len(rig.state.typed_buffer) == 2
    rig.press(BACKSPACE_KEY, now=6.0)  # ban over
    assert len(rig.state.typed_buffer) == 1


# --- Adrenaline Rush -------------------------------------------------------


def test_adrenaline_corrects_case_and_adjacent_as_correct():
    rig = Rig([fx(ADRENALINE_RUSH)])
    rig.press("H")  # case mismatch -> h
    rig.press("r")  # adjacent to e (r is right of e) -> e
    assert rig.text == "he" and rig.state.correct_prefix_len == 2
    assert (rig.state.counted_correct, rig.state.counted_total) == (2, 2)


def test_adrenaline_leaves_other_mistakes_alone():
    rig = Rig([fx(ADRENALINE_RUSH)])
    rig.press("h")
    rig.press("p")  # not adjacent to e
    assert rig.text == "hp" and rig.state.correct_prefix_len == 1
    assert (rig.state.counted_correct, rig.state.counted_total) == (1, 2)


def test_adrenaline_applies_before_double_tap_pairing():
    rig = Rig([fx(ADRENALINE_RUSH), fx(DOUBLE_TAP_CURSE)])
    assert rig.press("j").outcome == "ARMED"  # j is adjacent to h -> arms 'h'
    assert rig.state.armed_character == "h"
    assert rig.press("g").outcome == "APPLIED"  # g adjacent to h -> corrected, registers
    assert rig.text == "h" and rig.state.counted_correct == 1


def test_adrenaline_not_applied_with_phantom_fingers():
    rig = Rig([fx(ADRENALINE_RUSH), fx(PHANTOM_FINGERS)])
    rig.press("j")
    assert [e.kind for e in rig.state.typed_buffer] == ["phantom"]


def test_adrenaline_with_sudden_shift_corrects_lowercase_to_uppercase():
    rig = Rig([fx(ADRENALINE_RUSH), fx(SUDDEN_SHIFT)], shifted={0})
    rig.press("h")
    assert rig.text == "H" and rig.state.correct_prefix_len == 1


def test_adrenaline_expired_does_not_correct():
    rig = Rig([fx(ADRENALINE_RUSH, 0.0, 5.0)])
    rig.press("H", now=6.0)
    assert rig.text == "H" and rig.state.correct_prefix_len == 0


# --- Blood Tax -------------------------------------------------------------


def buf(text):
    return tuple(TypedEntry.of_char(c) for c in text)


def test_blood_tax_length_word_start_algorithm():
    assert blood_tax_length(buf("")) == 0
    assert blood_tax_length(buf("hello")) == 0
    assert blood_tax_length(buf("hello wor")) == 0  # one space: s0=6, s1=0
    assert blood_tax_length(buf("one two three fou")) == 4  # s0=14, s1=8, s2=4
    assert blood_tax_length(buf("one two ")) == 0  # s0=8, s1=4, s2=0
    assert blood_tax_length(buf("a b c d e")) == 4  # s0=8, s1=6, s2=4
    mixed = buf("ab ") + (TypedEntry.phantom(),) + buf("cd")
    assert blood_tax_length(mixed) == 0
    for text in ("", " ", "  ", "a  b  c", "x y z w v"):
        assert 0 <= blood_tax_length(buf(text)) <= len(text)


def test_blood_tax_truncates_on_typo_and_keeps_counters():
    rig = Rig([fx(BLOOD_TAX)], passage="one two three four")
    rig.type("one two three fo")
    ack = rig.press("x")  # typo at index 16 (expected 'u'): s0=14, s1=8, s2=4
    assert rig.text == "one "
    assert ack.removed_count == 13 and compact(ack)["removed_count"] == 13
    assert ack.outcome == "APPLIED"
    assert rig.state.counted_total == 17 and rig.state.counted_correct == 16
    assert rig.state.armed_character is None
    assert rig.state.correct_prefix_len == 4
    assert rig.state.peak_progress == 16 / len("one two three four")
    assert_digest_consistent(rig, ack)
    # Typing continues from the shortened buffer and the digest keeps tracking it.
    ack2 = rig.press("t")
    assert rig.text == "one t" and rig.state.correct_prefix_len == 5
    assert_digest_consistent(rig, ack2)


def test_blood_tax_never_below_zero_and_noop_on_empty():
    rig = Rig([fx(BLOOD_TAX)])
    ack = rig.press("z")  # typo with an empty-after-truncation buffer
    assert len(rig.state.typed_buffer) == 0 and ack.removed_count == 1
    assert rig.state.correct_prefix_len == 0
    assert_digest_consistent(rig, ack)


def test_blood_tax_ignores_correct_keys_and_backspace():
    rig = Rig([fx(BLOOD_TAX)])
    rig.type("hel")
    ack = rig.press(BACKSPACE_KEY)
    assert rig.text == "he" and ack.removed_count == 0
    assert "removed_count" not in compact(ack)


def test_blood_tax_corrected_keystroke_is_not_a_typo():
    rig = Rig([fx(BLOOD_TAX), fx(ADRENALINE_RUSH)])
    rig.type("hel")
    ack = rig.press("z")  # not adjacent to 'l' -> real typo
    assert ack.removed_count == 3 + 1 and rig.text == ""
    rig = Rig([fx(BLOOD_TAX), fx(ADRENALINE_RUSH)])
    rig.type("hel")
    ack = rig.press("K")  # adjacent to l (same row) -> corrected, no removal
    assert ack.removed_count == 0 and rig.text == "hell"


def test_blood_tax_with_double_tap_wrong_press_is_typo_arming_is_not():
    rig = Rig([fx(BLOOD_TAX), fx(DOUBLE_TAP_CURSE)], passage="ab cd ef gh")
    rig.type("aa")  # arm a, register a
    rig.type("bb")  # arm b, register b
    rig.type("  ")  # arm ' ', register ' '
    assert rig.text == "ab "
    assert rig.press("c").outcome == "ARMED" and rig.text == "ab "  # arming is no typo
    ack = rig.press("x")  # wrong second press: typo
    assert ack.removed_count == 3 and rig.text == ""
    assert rig.state.armed_character is None


def test_blood_tax_with_phantoms_removes_placeholders_without_counting():
    rig = Rig([fx(PHANTOM_FINGERS, 0.0, 5.0), fx(BLOOD_TAX)])
    rig.type("ab", now=1.0)
    assert rig.state.counted_total == 0 and len(rig.state.typed_buffer) == 2
    rig.press("x", now=6.0)  # phantoms ended; real typo truncates the phantoms
    assert len(rig.state.typed_buffer) == 0


def test_blood_tax_applies_under_backspace_ban():
    rig = Rig([fx(BLOOD_TAX), fx(BACKSPACE_BAN)])
    rig.type("hel")
    ack = rig.press("z")
    assert ack.removed_count == 4 and rig.text == ""


def test_blood_tax_digest_across_long_run_matches_full_crc():
    rig = Rig([fx(BLOOD_TAX)], passage="ab " * 80)
    for i in range(200):
        key = "x" if i % 17 == 16 else ("ab "[len(rig.state.typed_buffer) % 3])
        ack = rig.press(key)
        assert_digest_consistent(rig, ack)
        assert len(rig.state.typed_buffer) <= len(rig.passage)
    assert rig.state.crc_stack is not None
