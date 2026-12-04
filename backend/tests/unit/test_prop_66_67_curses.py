# Feature: hextype-mvp, Property 66: Blood Tax truncation never increases the buffer and never goes below zero
# Feature: hextype-mvp, Property 67: Adrenaline Rush correction is exactly case-mismatch-or-adjacent
"""Property tests for two of the new curse mechanics (Requirements 45.20, 45.21, 45.35, 45.36)."""

from __future__ import annotations

import string

from hypothesis import given, settings
from hypothesis import strategies as st

from app.domain.typing_engine import (
    QWERTY_ADJACENT,
    TypedEntry,
    apply_adrenaline_correction,
    blood_tax_length,
    qwerty_adjacent,
)

entries = st.one_of(
    st.sampled_from("ab ").map(TypedEntry.of_char),  # a small alphabet so spaces are frequent
    st.just(TypedEntry.phantom()),
)
buffers = st.lists(entries, max_size=60)


def _is_space(e: TypedEntry) -> bool:
    return e.kind == "char" and e.char == " "


@settings(max_examples=500)
@given(buf=buffers)
def test_blood_tax_length_is_bounded_and_lands_on_a_word_start(buf):
    n = blood_tax_length(buf)
    # Never grows the buffer and never goes below zero.
    assert 0 <= n <= len(buf)
    # The cut lands at the start of the buffer or right after a space (a word start).
    assert n == 0 or _is_space(buf[n - 1])


@settings(max_examples=500)
@given(buf=buffers)
def test_blood_tax_removes_at_least_the_current_word(buf):
    n = blood_tax_length(buf)
    last_space = max((i for i, e in enumerate(buf) if _is_space(e)), default=-1)
    # Everything after the last space (the word being typed) is always removed.
    assert n <= last_space + 1
    # With text but no space at all, the whole buffer goes.
    if buf and last_space == -1:
        assert n == 0


@settings(max_examples=300)
@given(buf=buffers)
def test_blood_tax_is_monotonic_when_applied_repeatedly(buf):
    once = blood_tax_length(buf)
    twice = blood_tax_length(buf[:once])
    assert twice <= once


letters = st.sampled_from(string.ascii_lowercase)
any_key = st.one_of(letters, letters.map(str.upper), st.sampled_from(list(" .,'-1")))


@settings(max_examples=500)
@given(key=any_key, expected=any_key, active=st.booleans())
def test_adrenaline_corrects_exactly_case_mismatch_or_adjacent(key, expected, active):
    out = apply_adrenaline_correction(key, expected, active)
    should_fix = active and key != expected and (key.lower() == expected.lower() or qwerty_adjacent(key, expected))
    assert out == (expected if should_fix else key)


@settings(max_examples=300)
@given(a=letters, b=letters)
def test_qwerty_adjacency_is_symmetric_irreflexive_and_case_insensitive(a, b):
    assert qwerty_adjacent(a, b) == qwerty_adjacent(b, a)
    assert not qwerty_adjacent(a, a)
    assert qwerty_adjacent(a.upper(), b) == qwerty_adjacent(a, b) == qwerty_adjacent(a, b.upper())


def test_every_letter_has_between_two_and_six_neighbours():
    for ch in string.ascii_lowercase:
        assert 2 <= len(QWERTY_ADJACENT[ch]) <= 6, ch
