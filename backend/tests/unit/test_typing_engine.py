"""Unit tests for the pure typing engine core."""

from dataclasses import replace

from app.domain.typing_engine import (
    PlayerTypingState,
    TypedEntry,
    accuracy_percent,
    accuracy_ratio,
    apply_backspace,
    apply_normal_typing,
    buffer_net_wpm,
    correct_prefix_length,
    count_uncorrected_errors,
    monkeytype_correct_chars,
    monkeytype_wpm,
    progress_percent,
    progress_ratio,
    wpm,
)

P = "Ab c"


def type_all(state, passage, keys):
    for k in keys:
        state = apply_normal_typing(state, passage, k).new_state
    return state


def test_correct_char_appends_and_counts():
    r = apply_normal_typing(PlayerTypingState(), P, "A")
    assert r.outcome == "APPLIED"
    assert r.new_state.typed_buffer == (TypedEntry.of_char("A"),)
    assert (r.new_state.counted_correct, r.new_state.counted_total) == (1, 1)


def test_case_significant():
    r = apply_normal_typing(PlayerTypingState(), P, "a")
    assert r.outcome == "APPLIED"
    assert (r.new_state.counted_correct, r.new_state.counted_total) == (0, 1)
    assert correct_prefix_length(r.new_state.typed_buffer, P) == 0


def test_space_and_punctuation_significant():
    s = type_all(PlayerTypingState(), "a, b", "a,x")
    assert correct_prefix_length(s.typed_buffer, "a, b") == 2
    assert (s.counted_correct, s.counted_total) == (2, 3)


def test_mistake_then_more_chars_up_to_cap():
    s = type_all(PlayerTypingState(), P, "xbc")
    assert len(s.typed_buffer) == 3
    assert correct_prefix_length(s.typed_buffer, P) == 0
    assert s.peak_progress == 0.0
    s = type_all(s, P, " ")
    assert len(s.typed_buffer) == 4


def test_buffer_full_is_noop():
    s = type_all(PlayerTypingState(), P, "xxxx")
    r = apply_normal_typing(s, P, "z")
    assert r.outcome == "NO_OP"
    assert r.new_state == s
    assert r.new_state.counted_total == 4


def test_backspace_removes_one_and_keeps_tally():
    s = type_all(PlayerTypingState(), P, "Ax")
    r = apply_backspace(s)
    assert r.outcome == "APPLIED"
    assert len(r.new_state.typed_buffer) == 1
    assert (r.new_state.counted_correct, r.new_state.counted_total) == (1, 2)
    assert accuracy_percent(r.new_state.counted_correct, r.new_state.counted_total) == 50.0


def test_backspace_decreases_prefix_but_peak_stays():
    s = type_all(PlayerTypingState(), P, "Ab")
    assert s.peak_progress == 0.5
    s = apply_backspace(s).new_state
    assert correct_prefix_length(s.typed_buffer, P) == 1
    assert s.peak_progress == 0.5


def test_backspace_clears_armed_character_nonempty_and_empty():
    s = replace(PlayerTypingState(), armed_character="A")
    r = apply_backspace(s)
    assert r.outcome == "NO_OP"
    assert r.new_state.armed_character is None
    assert r.new_state.typed_buffer == ()
    s = replace(type_all(PlayerTypingState(), P, "A"), armed_character="b")
    r = apply_backspace(s)
    assert r.outcome == "APPLIED"
    assert r.new_state.armed_character is None


def test_backspace_removes_placeholder():
    s = replace(PlayerTypingState(), typed_buffer=(TypedEntry.phantom(),))
    r = apply_backspace(s)
    assert r.outcome == "APPLIED"
    assert r.new_state.typed_buffer == ()


def test_placeholder_ends_prefix():
    buf = (TypedEntry.of_char("A"), TypedEntry.phantom(), TypedEntry.of_char(" "))
    assert correct_prefix_length(buf, "A b") == 1


def test_full_correct_buffer_reaches_full_progress():
    s = type_all(PlayerTypingState(), P, "Ab c")
    assert s.peak_progress == 1.0


def test_progress():
    assert progress_ratio(1, 4) == 0.25
    assert progress_percent(1, 3) == 33.3
    assert progress_percent(0, 0) == 0.0


def test_wpm_zero_before_one_second():
    assert wpm(50, 0.0) == 0.0
    assert wpm(50, 0.999) == 0.0


def test_wpm_value_and_rounding():
    assert wpm(50, 60.0) == 10.0
    assert wpm(10, 7.0) == round((10 / 5) / (7 / 60), 1)
    assert wpm(50, 1.0) == 600.0


def test_accuracy_defaults_and_rounding():
    assert accuracy_ratio(0, 0) == 1.0
    assert accuracy_percent(0, 0) == 100.0
    assert accuracy_percent(2, 3) == 66.7
    assert accuracy_ratio(2, 3) == 2 / 3  # unrounded for thresholds


def test_buffer_net_wpm_standard_formula():
    passage = "hello world test passage here!"
    # Clean typing: 25 chars in 30 s = 10.0 WPM
    clean = tuple(TypedEntry.of_char(c) for c in passage[:25])
    assert count_uncorrected_errors(clean, passage) == 0
    assert buffer_net_wpm(clean, passage, 30.0) == 10.0
    # One uncorrected typo in the middle does not collapse WPM to prefix-only:
    # (25 / 5 - 1) / 0.5 = 8.0 WPM
    one_typo = clean[:5] + (TypedEntry.of_char("X"),) + clean[6:]
    assert count_uncorrected_errors(one_typo, passage) == 1
    assert buffer_net_wpm(one_typo, passage, 30.0) == 8.0
    # Phantom placeholder counts as 1 uncorrected error
    with_phantom = clean[:5] + (TypedEntry.phantom(),) + clean[6:]
    assert count_uncorrected_errors(with_phantom, passage) == 1
    assert buffer_net_wpm(with_phantom, passage, 30.0) == 8.0
    # Random mashing clamps at 0.0 instead of going negative
    garbage = tuple(TypedEntry.of_char("z") for _ in range(25))
    assert buffer_net_wpm(garbage, passage, 30.0) == 0.0
    # Under 1 second is 0 during live racing, but allowed with min_elapsed=0 at closure
    assert buffer_net_wpm(clean, passage, 0.5, min_elapsed=1.0) == 0.0
    assert buffer_net_wpm(clean, passage, 0.5, min_elapsed=0.0) == 600.0


def test_monkeytype_word_based_wpm():
    passage = "the quick brown fox"
    # Clean completed + active partial word: "the qu" (6 chars)
    partial = tuple(TypedEntry.of_char(c) for c in "the qu")
    assert monkeytype_correct_chars(partial, passage) == 6
    # Error in "quick" disqualifies the whole word ("quick " = 6 chars), leaving "the " (4) + "brown fox" (9) = 13
    broken = tuple(
        TypedEntry.of_char("X") if i == 5 else TypedEntry.of_char(c)
        for i, c in enumerate(passage)
    )
    assert monkeytype_correct_chars(broken, passage) == 13
    assert monkeytype_wpm(broken, passage, 30.0) == round((13 / 5) / 0.5, 1)
    # Phantom inside a word also invalidates that word
    with_phantom = tuple(
        TypedEntry.phantom() if i == 1 else TypedEntry.of_char(c)
        for i, c in enumerate("the quick")
    )
    assert monkeytype_correct_chars(with_phantom, passage) == 5  # "quick" (5) only
    assert monkeytype_wpm(partial, passage, 0.5, min_elapsed=1.0) == 0.0
