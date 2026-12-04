"""Match domain model and lifecycle (pure: no I/O, no clock reads, no asyncio).

Covers Match_State transitions (Req 7.7), timed closure and Winner determination
(Req 43) and closed-match immutability (Req 9.12). All times are Game_Server_Clock monotonic seconds passed in by the caller.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Collection, Literal, Optional

from app.domain.errors import DomainError, IllegalTransition
from app.domain.power_engine import Effect, Ward
from app.domain.rate_limit import TokenBucketState
from app.domain import ranking
from app.domain.typing_engine import PlayerTypingState, monkeytype_wpm, resolve_prefix

PlayerId = str
MatchId = str


class MatchState(str, Enum):
    COUNTDOWN = "COUNTDOWN"
    RACING = "RACING"
    FINISHED = "FINISHED"
    CANCELLED = "CANCELLED"


# Only legal Match_State transitions (Glossary, Req 7.7).
MATCH_TRANSITIONS: frozenset[tuple[MatchState, MatchState]] = frozenset(
    {
        (MatchState.COUNTDOWN, MatchState.CANCELLED),
        (MatchState.COUNTDOWN, MatchState.RACING),
        (MatchState.RACING, MatchState.FINISHED),
    }
)

CLOSED_STATES: frozenset[MatchState] = frozenset(
    {MatchState.FINISHED, MatchState.CANCELLED}
)


class MatchClosedError(DomainError):
    """A mutation was attempted on a Closed_Match (Req 9.12)."""


class MatchNotRacingError(DomainError):
    """An operation that requires RACING was attempted in another open state."""


class CloseReason(str, Enum):
    """Why a RACING Match must close (Req 43.14)."""

    ALL_DONE = "ALL_DONE"  # no Active_Player remains
    DEADLINE = "DEADLINE"  # the Match_Deadline was reached (Req 43.1)


PlayerStatus = Literal["ACTIVE", "FINISHED", "DNF"]


@dataclass
class MatchPlayerState:
    typing: PlayerTypingState = field(default_factory=PlayerTypingState)
    active_effects: list[Effect] = field(default_factory=list)
    # IRON_WILL Ward on this Player (Req 45.23); not an Effect, not a Curse.
    ward: Optional[Ward] = None
    # SUDDEN_SHIFT Shifted_Positions retained for this Player (Req 45.17, 45.30).
    shifted_positions: frozenset[int] = frozenset()
    # Hook: the service refills this to capacity at RACING start (Req 7.3, 37.1).
    rate_bucket: TokenBucketState = field(
        default_factory=lambda: TokenBucketState(tokens=0.0, last_refill=0.0)
    )
    status: PlayerStatus = "ACTIVE"
    present_at_start: bool = False
    last_power_activation_at: Optional[float] = None
    seen_activation_request_ids: dict[str, Any] = field(default_factory=dict)
    joined_at: float = 0.0  # Room join time, used for DNF tie-break (Req 9.10)
    # Correct_Chars and held WPM samples at each elapsed second during RACING.
    dnf_correct_chars: Optional[int] = None
    dnf_elapsed_seconds: Optional[float] = None
    dnf_wpm: Optional[float] = None
    wpm_samples: list[float] = field(default_factory=list)
    jumpscare_used: bool = False
    last_jumpscare_at: Optional[float] = None


@dataclass
class Match:
    match_id: MatchId
    room_code: str
    passage_id: str
    passage_text: str
    state: MatchState = MatchState.COUNTDOWN
    start_time: Optional[float] = None
    countdown_deadline: Optional[float] = None
    max_duration_deadline: Optional[float] = None  # Match_Deadline (Req 43.1)
    players: dict[PlayerId, MatchPlayerState] = field(default_factory=dict)
    winner_id: Optional[PlayerId] = None
    payment_status: Literal["UNPAID", "PAID"] = "UNPAID"
    # Timed-match fields (Requirement 43)
    passage_ids: list[str] = field(default_factory=list)
    duration_seconds: Optional[float] = None
    ranking: list[ranking.RankedPlayer] = field(default_factory=list)
    # Match_Seed: 64-bit, server-only, drawn at Countdown (Req 45.31, glossary).
    match_seed: int = 0
    # Successful activations so far; the ctivation order input of Power randomness.
    activation_count: int = 0
    # Loadout_Snapshot per Player, fixed at Countdown (Req 45.9); each Player sees only their own.
    loadout_snapshots: dict[PlayerId, tuple[str, ...]] = field(default_factory=dict)
    # vs-AI mode (additive): "MULTIPLAYER" | "AI"; difficulty only for AI.
    mode: str = "MULTIPLAYER"
    ai_difficulty: Optional[str] = None

    @property
    def is_closed(self) -> bool:
        return self.state in CLOSED_STATES


def transition_match(match: Match, new_state: MatchState) -> None:
    """Apply a legal Match_State transition or raise (Req 7.7)."""
    if (match.state, new_state) not in MATCH_TRANSITIONS:
        raise IllegalTransition(match.state.value, new_state.value)
    match.state = new_state


def is_active_player(player: MatchPlayerState) -> bool:
    """Active_Player: not finished, not DNF. Disconnected-in-grace is still active."""
    return player.status == "ACTIVE"


def active_player_ids(match: Match) -> list[PlayerId]:
    return [pid for pid, p in match.players.items() if is_active_player(p)]


def _require_open_racing(match: Match) -> None:
    if match.is_closed:
        raise MatchClosedError(match.match_id)
    if match.state is not MatchState.RACING:
        raise MatchNotRacingError(match.state.value)


def start_racing(match: Match, now: float, duration: float) -> None:
    """COUNTDOWN -> RACING, record Start_Time (Req 7.3, 7.6).

    Hook: the service must then reset every player's last consumed sequence
    (typing_engine.reset_for_racing) and fill every token bucket.
    """
    transition_match(match, MatchState.RACING)
    match.start_time = now
    match.max_duration_deadline = now + duration  # Match_Deadline
    match.duration_seconds = duration
    for p in match.players.values():
        p.present_at_start = True


def cancel_match(match: Match) -> None:
    """COUNTDOWN -> CANCELLED (Req 7.5)."""
    transition_match(match, MatchState.CANCELLED)


def record_wpm_samples(match: Match, player: MatchPlayerState, now: float) -> None:
    """Fill 1-second Monkeytype WPM samples up to ``int(elapsed)`` using ``player``'s current buffer."""
    if match.start_time is None:
        return
    elapsed = max(0.0, now - match.start_time)
    if match.duration_seconds:
        elapsed = min(elapsed, float(match.duration_seconds))
    target_sec = int(elapsed)
    while len(player.wpm_samples) < target_sec:
        sec = float(len(player.wpm_samples) + 1)
        player.wpm_samples.append(
            monkeytype_wpm(
                player.typing.typed_buffer,
                match.passage_text,
                sec,
                player.shifted_positions,
                min_elapsed=1.0,
            )
        )


def average_held_wpm(
    match: Match, player: MatchPlayerState, duration: float
) -> float:
    """Average of per-second WPM values held during the race (falls back if < 1 s)."""
    if player.wpm_samples:
        return round(sum(player.wpm_samples) / len(player.wpm_samples), 1)
    return monkeytype_wpm(
        player.typing.typed_buffer,
        match.passage_text,
        duration,
        player.shifted_positions,
        min_elapsed=0.0,
    )


def _freeze_dnf_stats(match: Match, player: MatchPlayerState, now: Optional[float]) -> None:
    player.dnf_correct_chars = _correct_chars(match, player)
    if now is not None and match.start_time is not None:
        record_wpm_samples(match, player, now)
        elapsed = max(0.0, now - match.start_time)
        if match.duration_seconds:
            elapsed = min(elapsed, float(match.duration_seconds))
        player.dnf_elapsed_seconds = elapsed
        player.dnf_wpm = average_held_wpm(match, player, elapsed)


def mark_dnf(match: Match, player_id: PlayerId, now: Optional[float] = None) -> None:
    """Mark an Active player DNF (leave, grace expiry). Progress is preserved."""
    _require_open_racing(match)
    player = match.players[player_id]
    if player.status == "ACTIVE":
        _freeze_dnf_stats(match, player, now)
        player.status = "DNF"
        player.active_effects.clear()
        player.ward = None
        player.shifted_positions = frozenset()


def close_reason(match: Match, now: float) -> Optional[CloseReason]:
    """Return why the Match must close at ``now``, or None (Req 43.14).

    The Match_Deadline wins over ALL_DONE (nobody Active) when both hold.
    """
    if match.state is not MatchState.RACING:
        return None
    if match.max_duration_deadline is not None and now >= match.max_duration_deadline:
        return CloseReason.DEADLINE
    if not active_player_ids(match):
        return CloseReason.ALL_DONE
    return None


# ---------------------------------------------------------------------------
# Timed-match closure (Requirement 43)
# ---------------------------------------------------------------------------


def _correct_chars(match: Match, player: MatchPlayerState) -> int:
    return resolve_prefix(player.typing, match.passage_text)


def close_timed_match(
    match: Match, disconnected: Collection[PlayerId] = (), now: Optional[float] = None
) -> list[ranking.RankedPlayer]:
    """Close a timed Match (Req 43.5, 43.11, 43.13, 43.14, 23.9, 9.12).

    Order: (1) end all Effects, (2) ACTIVE connected players become FINISHED
    (Full_Time_Players), (3) ACTIVE players in ``disconnected`` (in grace)
    become DNF, (4) rank, (5) Winner, (6) RACING -> FINISHED. Players already
    DNF keep their DNF-instant score. Returns the ranked list.
    """
    if match.is_closed:
        raise MatchClosedError(match.match_id)
    if match.state is not MatchState.RACING:
        raise MatchNotRacingError(match.state.value)
    for p in match.players.values():
        p.active_effects.clear()
        p.ward = None
        p.shifted_positions = frozenset()
    for pid, p in match.players.items():
        if p.status != "ACTIVE":
            continue
        if pid in disconnected:
            _freeze_dnf_stats(match, p, now)
            p.status = "DNF"
        else:
            if now is not None:
                record_wpm_samples(match, p, now)
            p.status = "FINISHED"

    full: list[ranking.TimedEntry] = []
    dnf: list[ranking.DnfTimedEntry] = []
    for pid, p in match.players.items():
        if p.status == "FINISHED":
            t = p.typing
            full.append(
                ranking.TimedEntry(
                    pid,
                    _correct_chars(match, p),
                    t.counted_correct,
                    t.counted_total,
                    t.last_progress_elapsed,
                    t.last_progress_seq,
                    p.joined_at,
                )
            )
        else:
            chars = (
                p.dnf_correct_chars
                if p.dnf_correct_chars is not None
                else _correct_chars(match, p)
            )
            dnf.append(ranking.DnfTimedEntry(pid, chars, p.joined_at))
    ranked = ranking.rank_timed(full, dnf)

    present = sum(1 for p in match.players.values() if p.present_at_start)
    has_forfeit = bool(dnf)
    match.winner_id = None
    if present >= 2 and full:
        top = ranked[0]
        top_chars = next(e.correct_chars for e in full if e.player_id == top.player_id)
        if top.result == "FINISHED" and (top_chars > 0 or has_forfeit):
            match.winner_id = top.player_id

    transition_match(match, MatchState.FINISHED)
    match.ranking = ranked
    return ranked
