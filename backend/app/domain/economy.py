"""Pure economy engine: reward entitlements, reward cap, price lookups, ledger keys.

No I/O. Threshold comparisons use unrounded ratios (Req 12.9, 25.7).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Mapping, Optional, Sequence

RewardType = Literal["participation", "win", "accuracy_bonus"]

# Fixed processing order of reward types for one Player (Req 26.6).
REWARD_ORDER: tuple[RewardType, ...] = ("participation", "win", "accuracy_bonus")

# Defaults from Req 25.8; callers normally pass GameConfig.reward_table.
DEFAULT_REWARD_TABLE: dict[str, int] = {
    "participation": 10,
    "win": 25,
    "accuracy_bonus": 15,
    "accuracy_threshold_pct": 95,
    "participation_progress_threshold_pct": 25,
    "cap": 100,
}


@dataclass(frozen=True)
class RewardEntitlement:
    player_id: str
    reward_type: RewardType
    requested_amount: int


@dataclass(frozen=True)
class PlayerResultView:
    """Per-player closed-match facts. Ratios are unrounded, 0.0 to 1.0."""

    player_id: str
    peak_progress: float
    finished: bool
    accuracy: float
    present_at_start: bool = True


@dataclass(frozen=True)
class MatchResultView:
    players: Sequence[PlayerResultView]


@dataclass(frozen=True)
class CappedReward:
    reward_type: RewardType
    requested: int
    granted: int
    capped: bool


def compute_entitlements(
    match_result: MatchResultView,
    winner_id: Optional[str],
    reward_table: Mapping[str, int] = DEFAULT_REWARD_TABLE,
) -> list[RewardEntitlement]:
    """Reward entitlements of a closed Match (Req 25).

    Returns [] if nobody finished. Without a Winner, only Finished players get
    participation. With a Winner: participation for present players at or above
    the progress threshold, win for the Winner, accuracy bonus for Finished
    players at or above the accuracy threshold.
    """
    players = list(match_result.players)
    if not any(p.finished for p in players):
        return []

    part_min = reward_table["participation_progress_threshold_pct"] / 100
    acc_min = reward_table["accuracy_threshold_pct"] / 100
    has_winner = winner_id is not None

    out: list[RewardEntitlement] = []
    for p in players:
        types: list[RewardType] = []
        if has_winner:
            if p.present_at_start and p.peak_progress >= part_min:
                types.append("participation")
            if p.player_id == winner_id:
                types.append("win")
            if p.finished and p.accuracy >= acc_min:
                types.append("accuracy_bonus")
        elif p.finished:
            types.append("participation")
        for t in types:
            out.append(RewardEntitlement(p.player_id, t, reward_table[t]))
    return out


@dataclass(frozen=True)
class TimedPlayerResult:
    """Per-player facts of a closed timed Match (Req 43.15)."""

    player_id: str
    correct_chars: int
    correct_counted: int
    total_counted: int
    result: Literal["FINISHED", "DNF"]
    present_at_start: bool = True


@dataclass(frozen=True)
class TimedMatchResultView:
    players: Sequence[TimedPlayerResult]


def meets_min_score(correct_chars: int, match_duration_s: float, reward_min_wpm: int) -> bool:
    """Exact integer test: correct_chars * 60 >= reward_min_wpm * 5 * duration (Req 43.15)."""
    return correct_chars * 60 >= reward_min_wpm * 5 * match_duration_s


def compute_timed_entitlements(
    match_result: TimedMatchResultView,
    winner_id: Optional[str],
    reward_table: Mapping[str, int] = DEFAULT_REWARD_TABLE,
    match_duration_s: float = 120,
    reward_min_wpm: int = 10,
) -> list[RewardEntitlement]:
    """Timed reward entitlements (Req 43.15, 43.16).

    Only FINISHED players present at Start_Time who meet the minimum score
    qualify (DNF is excluded). Qualifiers get participation; the Winner gets
    win if qualified; qualifiers with exact Accuracy >= threshold get the
    accuracy bonus. Nobody qualifying yields no entitlements.
    """
    acc_pct = reward_table["accuracy_threshold_pct"]
    out: list[RewardEntitlement] = []
    for p in match_result.players:
        if p.result != "FINISHED" or not p.present_at_start:
            continue
        if not meets_min_score(p.correct_chars, match_duration_s, reward_min_wpm):
            continue
        types: list[RewardType] = ["participation"]
        if p.player_id == winner_id:
            types.append("win")
        # Accuracy is 1 with no Counted_Keystrokes; exact integer comparison.
        if p.total_counted == 0 or p.correct_counted * 100 >= acc_pct * p.total_counted:
            types.append("accuracy_bonus")
        for t in types:
            out.append(RewardEntitlement(p.player_id, t, reward_table[t]))
    return out


def apply_reward_cap(
    requested: int,
    already_granted_in_window: int,
    cap: int,
) -> tuple[int, bool]:
    """Return (granted, capped). granted = min(requested, max(0, cap - already))."""
    granted = min(requested, max(0, cap - already_granted_in_window))
    granted = max(0, granted)
    return granted, granted < requested


def apply_caps_in_order(
    requests: Mapping[str, int],
    already_granted_in_window: int,
    cap: int,
) -> list[CappedReward]:
    """Apply the cap to one Player's rewards in order participation, win, accuracy_bonus.

    Every requested type yields an entry, even when granted is 0 (Req 26.7).
    """
    used = already_granted_in_window
    out: list[CappedReward] = []
    for t in REWARD_ORDER:
        if t not in requests:
            continue
        granted, capped = apply_reward_cap(requests[t], used, cap)
        used += granted
        out.append(CappedReward(t, requests[t], granted, capped))
    return out


def price_of(power: str, price_table: Mapping[str, int]) -> Optional[int]:
    """Price of a Power, or None when it is not in the Price_Table."""
    return price_table.get(power)


def purchase_total(power: str, quantity: int, price_table: Mapping[str, int]) -> Optional[int]:
    """price * quantity, or None for an unknown Power."""
    price = price_of(power, price_table)
    return None if price is None else price * quantity


# --- Ledger reference keys -------------------------------------------------

def starting_balance_key(player_id: str) -> str:
    return f"starting_balance:{player_id}"


def reward_key(match_id: str, player_id: str, reward_type: str) -> str:
    return f"reward:{match_id}:{player_id}:{reward_type}"


def purchase_key(player_id: str, purchase_id: str) -> str:
    return f"purchase:{player_id}:{purchase_id}"
