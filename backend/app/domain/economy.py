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
    "participation": 40,
    "win": 120,
    "accuracy_bonus": 40,
    "accuracy_threshold_pct": 95,
    "participation_progress_threshold_pct": 25,
    "cap": 600,
}


@dataclass(frozen=True)
class RewardEntitlement:
    player_id: str
    reward_type: RewardType
    requested_amount: int


@dataclass(frozen=True)
class CappedReward:
    reward_type: RewardType
    requested: int
    granted: int
    capped: bool


@dataclass(frozen=True)
class TimedPlayerResult:
    """Per-player facts of a closed timed Match (Req 43.15)."""

    player_id: str
    correct_chars: int
    correct_counted: int
    total_counted: int
    result: Literal["FINISHED", "DNF"]
    present_at_start: bool = True
    net_wpm: Optional[float] = None


@dataclass(frozen=True)
class TimedMatchResultView:
    players: Sequence[TimedPlayerResult]
    has_dnf: bool = False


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

    Only FINISHED players present at Start_Time qualify (DNF is excluded).
    Normally players must meet ``reward_min_wpm``; when an opponent exited early
    (forfeit / DNF), staying FINISHED players qualify regardless of min WPM.
    """
    acc_pct = reward_table["accuracy_threshold_pct"]
    has_forfeit = match_result.has_dnf or any(p.result == "DNF" for p in match_result.players)
    out: list[RewardEntitlement] = []
    for p in match_result.players:
        if p.result != "FINISHED" or not p.present_at_start:
            continue
        if not has_forfeit:
            qualified = (
                p.net_wpm >= reward_min_wpm
                if p.net_wpm is not None
                else meets_min_score(p.correct_chars, match_duration_s, reward_min_wpm)
            )
            if not qualified:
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


def reward_amount(
    reward_table: Mapping[str, int], reward_type: str, mode: str = "MULTIPLAYER",
    ai_difficulty: Optional[str] = None,
) -> int:
    """Coins requested for one reward type: the multiplayer table, or the AI table of
    ``ai_difficulty`` (config keys ``reward.ai.<DIFF>.<type>``)."""
    if mode == "AI":
        return reward_table[f"ai.{ai_difficulty}.{reward_type}"]
    return reward_table[reward_type]


def reward_cap_for(reward_table: Mapping[str, int], mode: str = "MULTIPLAYER") -> int:
    """Per-window cap of a mode: ``reward.cap`` (multiplayer) or ``reward.ai_cap`` (AI)."""
    return reward_table["ai_cap" if mode == "AI" else "cap"]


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
