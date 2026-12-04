"""Unit tests for domain/match.py (Req 7.7, 43.5, 43.14, 9.12)."""

from __future__ import annotations

import itertools

import pytest

from app.domain.errors import IllegalTransition
from app.domain.match import (
    MATCH_TRANSITIONS,
    CloseReason,
    Match,
    MatchClosedError,
    MatchPlayerState,
    MatchState,
    average_held_wpm,
    cancel_match,
    close_reason,
    close_timed_match,
    mark_dnf,
    record_wpm_samples,
    start_racing,
    transition_match,
)
from app.domain.typing_engine import TypedEntry


def make_match(n=3, state=MatchState.COUNTDOWN) -> Match:
    m = Match(
        match_id="m1",
        room_code="ABCDEF",
        passage_id="p1",
        passage_text="abc",
        players={f"p{i}": MatchPlayerState() for i in range(n)},
    )
    m.state = state
    return m


def racing(n=3) -> Match:
    m = make_match(n)
    start_racing(m, 100.0, 120.0)
    return m


@pytest.mark.parametrize(
    "a,b", list(itertools.product(list(MatchState), list(MatchState)))
)
def test_all_transitions(a, b):
    m = make_match(state=a)
    if (a, b) in MATCH_TRANSITIONS:
        transition_match(m, b)
        assert m.state is b
    else:
        with pytest.raises(IllegalTransition):
            transition_match(m, b)
        assert m.state is a


def test_legal_set_exact():
    assert MATCH_TRANSITIONS == {
        (MatchState.COUNTDOWN, MatchState.CANCELLED),
        (MatchState.COUNTDOWN, MatchState.RACING),
        (MatchState.RACING, MatchState.FINISHED),
    }


def test_start_racing_sets_times_and_presence():
    m = racing()
    assert m.state is MatchState.RACING
    assert m.start_time == 100.0 and m.max_duration_deadline == 220.0 and m.duration_seconds == 120.0
    assert all(p.present_at_start for p in m.players.values())


def test_cancel():
    m = make_match()
    cancel_match(m)
    assert m.state is MatchState.CANCELLED and m.is_closed


def test_close_reason_none_while_waiting():
    m = racing()
    assert close_reason(m, 150.0) is None


def test_close_reason_all_done():
    m = racing(2)
    mark_dnf(m, "p0")
    assert close_reason(m, 101.0) is None
    mark_dnf(m, "p1")
    assert close_reason(m, 101.0) is CloseReason.ALL_DONE


def test_close_reason_deadline():
    m = racing()
    assert close_reason(m, 219.9) is None
    assert close_reason(m, 220.0) is CloseReason.DEADLINE


def test_deadline_wins_over_all_done():
    m = racing(2)
    mark_dnf(m, "p0")
    mark_dnf(m, "p1")
    assert close_reason(m, 220.0) is CloseReason.DEADLINE


def test_close_reason_not_racing():
    assert close_reason(make_match(), 1e9) is None


def test_close_freezes_match():
    m = racing()
    close_timed_match(m)
    assert m.state is MatchState.FINISHED
    assert [p.status for p in m.players.values()] == ["FINISHED"] * 3
    assert close_reason(m, 1e9) is None
    with pytest.raises(MatchClosedError):
        mark_dnf(m, "p1")
    with pytest.raises(MatchClosedError):
        close_timed_match(m)


def test_nobody_typed_no_winner():
    m = racing()
    close_timed_match(m)
    assert m.winner_id is None


def test_dnf_preserves_progress():
    m = racing()
    p = m.players["p1"]
    p.typing = type(p.typing)(peak_progress=0.4)
    mark_dnf(m, "p1", now=130.0)
    assert p.status == "DNF" and p.typing.peak_progress == 0.4
    assert p.dnf_elapsed_seconds == 30.0
    assert p.dnf_wpm == 0.0


def test_forfeit_declares_staying_player_winner_even_with_zero_chars():
    m = racing(2)
    mark_dnf(m, "p0", now=105.0)
    ranked = close_timed_match(m, now=220.0)
    assert ranked[0].player_id == "p1" and ranked[0].result == "FINISHED"
    assert ranked[1].player_id == "p0" and ranked[1].result == "DNF"
    assert m.winner_id == "p1"


def test_average_held_wpm_samples_each_second():
    m = make_match(1)
    m.passage_text = "hello world test"
    start_racing(m, 100.0, 10.0)
    p = m.players["p0"]
    # Before 2s elapsed, player holds "hello" (5 chars) -> s=1: 60.0, s=2: 30.0
    p.typing = type(p.typing)(typed_buffer=tuple(TypedEntry.of_char(c) for c in "hello"))
    record_wpm_samples(m, p, 102.5)
    assert p.wpm_samples == [60.0, 30.0]
    # Close at 104.0 fills seconds 3 and 4 with the current buffer: s=3: 20.0, s=4: 15.0
    close_timed_match(m, now=104.0)
    assert average_held_wpm(m, p, 4.0) == round((60.0 + 30.0 + 20.0 + 15.0) / 4, 1)
