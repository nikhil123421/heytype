"""Pure timed-Match ranking (Requirement 43 criteria 10 and 11).

No I/O and no clock reads. Every time value is a server-provided number: the
elapsed monotonic time from Start_Time and the Room_Queue_Sequence assigned at
dequeue of the Keystroke that last increased the Correct_Prefix.
"""

from __future__ import annotations

from dataclasses import dataclass
from fractions import Fraction
from typing import Literal, Sequence


@dataclass(frozen=True)
class RankedPlayer:
    player_id: str
    rank: int  # 1..n
    result: Literal["FINISHED", "DNF"]


@dataclass(frozen=True)
class TimedEntry:
    """A Full_Time_Player at Match closure."""

    player_id: str
    correct_chars: int  # Net_Score is proportional to this (fixed duration)
    correct_counted: int  # correct Counted_Keystrokes
    total_counted: int  # all Counted_Keystrokes
    last_progress_elapsed: float | None  # Last_Progress_Mark elapsed time
    last_progress_seq: int | None  # Last_Progress_Mark Room_Queue_Sequence
    joined_at: float


@dataclass(frozen=True)
class DnfTimedEntry:
    """A DNF Player with Correct_Chars at the DNF instant."""

    player_id: str
    correct_chars_at_dnf: int
    joined_at: float


def accuracy_fraction(correct_counted: int, total_counted: int) -> Fraction:
    """Exact unrounded Accuracy; 1 when no Counted_Keystrokes exist."""
    if total_counted == 0:
        return Fraction(1)
    return Fraction(correct_counted, total_counted)


def _timed_key(e: TimedEntry):
    has_mark = e.last_progress_elapsed is not None and e.last_progress_seq is not None
    return (
        -e.correct_chars,
        -accuracy_fraction(e.correct_counted, e.total_counted),
        0 if has_mark else 1,
        e.last_progress_elapsed if has_mark else 0.0,
        e.last_progress_seq if has_mark else 0,
        e.joined_at,
    )


def rank_timed(
    full_time: Sequence[TimedEntry],
    dnf: Sequence[DnfTimedEntry],
) -> list[RankedPlayer]:
    """Rank Full_Time_Players by Net_Score, Accuracy, Last_Progress_Mark
    (elapsed, then Room_Queue_Sequence; no mark ranks last), then join time.
    DNF Players follow, by Correct_Chars at DNF desc then join time (43.10, 43.11).
    """
    ranked: list[RankedPlayer] = []
    for e in sorted(full_time, key=_timed_key):
        ranked.append(RankedPlayer(e.player_id, len(ranked) + 1, "FINISHED"))
    for d in sorted(dnf, key=lambda x: (-x.correct_chars_at_dnf, x.joined_at)):
        ranked.append(RankedPlayer(d.player_id, len(ranked) + 1, "DNF"))
    return ranked
