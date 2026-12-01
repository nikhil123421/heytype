"""Tests for the timed-match domain path (Req 43.1, 43.5, 43.11, 43.13, 43.14, 23.9, 9.12)."""

from __future__ import annotations

import pytest

from app.domain.match import (
    CloseReason,
    Match,
    MatchClosedError,
    MatchPlayerState,
    MatchState,
    close_reason,
    close_timed_match,
    mark_dnf,
    start_racing,
)
from app.domain.power_engine import Effect
from app.domain.typing_engine import PlayerTypingState, TypedEntry

PASSAGE = "abcdefghij"


def typing(n_correct, counted=None, mark=None):
    buf = tuple(TypedEntry.of_char(c) for c in PASSAGE[:n_correct])
    return PlayerTypingState(
        typed_buffer=buf,
        counted_correct=n_correct if counted is None else counted[0],
        counted_total=n_correct if counted is None else counted[1],
        correct_prefix_len=n_correct,
        last_progress_elapsed=mark[0] if mark else (1.0 if n_correct else None),
        last_progress_seq=mark[1] if mark else (1 if n_correct else None),
    )


def timed_match(scores, duration=120.0) -> Match:
    players = {}
    for i, s in enumerate(scores):
        players[f"p{i}"] = MatchPlayerState(typing=typing(s), joined_at=float(i))
    m = Match("m1", "ABCDEF", "x", PASSAGE, players=players)
    m.state = MatchState.COUNTDOWN
    start_racing(m, 100.0, duration)
    return m


def test_start_racing_sets_deadline():
    m = timed_match([0, 0])
    assert m.max_duration_deadline == 220.0 and m.duration_seconds == 120.0
    assert m.passage_ids == []


def test_close_reason_deadline_and_all_done():
    m = timed_match([1, 2])
    assert close_reason(m, 219.9) is None
    assert close_reason(m, 220.0) is CloseReason.DEADLINE
    assert close_reason(m, 999.0) is CloseReason.DEADLINE
    mark_dnf(m, "p0")
    assert close_reason(m, 150.0) is None
    mark_dnf(m, "p1")
    assert close_reason(m, 150.0) is CloseReason.ALL_DONE


def test_close_order_and_winner():
    m = timed_match([3, 5, 4])
    m.players["p0"].active_effects.append(Effect("FOG_OF_FEAR", "p1", "p0", 100.0, 300.0))
    ranked = close_timed_match(m)
    assert m.state is MatchState.FINISHED
    assert all(p.active_effects == [] for p in m.players.values())
    assert [p.status for p in m.players.values()] == ["FINISHED"] * 3
    assert [(r.player_id, r.rank, r.result) for r in ranked] == [
        ("p1", 1, "FINISHED"), ("p2", 2, "FINISHED"), ("p0", 3, "FINISHED")]
    assert m.winner_id == "p1" and m.ranking == ranked


def test_disconnected_in_grace_becomes_dnf_ranked_last():
    m = timed_match([9, 2])
    ranked = close_timed_match(m, disconnected={"p0"})
    assert m.players["p0"].status == "DNF"
    assert [(r.player_id, r.result) for r in ranked] == [("p1", "FINISHED"), ("p0", "DNF")]
    assert m.winner_id == "p1"


def test_one_present_no_winner():
    m = timed_match([5])
    close_timed_match(m)
    assert m.winner_id is None


def test_only_one_full_time_but_two_present_has_winner():
    m = timed_match([5, 7])
    mark_dnf(m, "p1")
    close_timed_match(m)
    assert m.winner_id == "p0"


def test_zero_score_no_winner():
    m = timed_match([0, 0])
    close_timed_match(m)
    assert m.winner_id is None


def test_tie_broken_by_ranking():
    m = timed_match([4, 4])
    m.players["p0"].typing = typing(4, counted=(3, 4))  # lower accuracy
    close_timed_match(m)
    assert m.winner_id == "p1"


def test_dnf_snapshot_used():
    m = timed_match([6, 3, 3])
    m.players["p0"].typing = typing(6)
    mark_dnf(m, "p0")
    m.players["p0"].typing = typing(1)  # later state must not matter
    assert m.players["p0"].dnf_correct_chars == 6
    mark_dnf(m, "p1")
    m.players["p1"].dnf_correct_chars = 2
    ranked = close_timed_match(m)
    assert [r.player_id for r in ranked] == ["p2", "p0", "p1"]


def test_frozen_afterwards():
    m = timed_match([2, 1])
    close_timed_match(m)
    assert close_reason(m, 1e9) is None
    with pytest.raises(MatchClosedError):
        close_timed_match(m)
    with pytest.raises(MatchClosedError):
        mark_dnf(m, "p0")
