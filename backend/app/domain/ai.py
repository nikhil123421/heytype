"""vs-AI mode: bot identity, difficulty profiles and pure keystroke/curse planning.

No I/O, no clock reads. Randomness is passed in (``random.Random``), so tests are
deterministic and the service seeds it from ``secrets`` per match.
"""

from __future__ import annotations

import random
import uuid
from dataclasses import dataclass
from typing import Collection, Optional

from app.domain import typing_engine

MODE_MULTIPLAYER = "MULTIPLAYER"
MODE_AI = "AI"

BOT_PREFIX = "ai-"
BOT_SID = "bot"  # sentinel channel id: a bot Member is always "connected"

DIFFICULTIES: tuple[str, ...] = ("EASY", "MEDIUM", "HARD")

JITTER = 0.15  # +-15% per keystroke interval


@dataclass(frozen=True)
class BotProfile:
    difficulty: str
    target_wpm: float  # net WPM (typos and corrections already accounted for)
    typo_rate: float  # probability a keystroke on a clean buffer is a typo
    curse_interval: Optional[float]  # seconds between casts; None = never casts


PROFILES: dict[str, BotProfile] = {
    "EASY": BotProfile("EASY", 30.0, 0.05, None),
    "MEDIUM": BotProfile("MEDIUM", 50.0, 0.03, 35.0),
    "HARD": BotProfile("HARD", 75.0, 0.02, 25.0),
}


def is_bot_id(player_id: object) -> bool:
    return isinstance(player_id, str) and player_id.startswith(BOT_PREFIX)


def make_bot_id(difficulty: str) -> str:
    return f"{BOT_PREFIX}{difficulty.lower()}-{uuid.uuid4()}"


def bot_username(difficulty: str) -> str:
    return f"THE MACHINE \u00b7 {difficulty}"


def mean_keystroke_interval(profile: BotProfile) -> float:
    """Mean seconds between keystrokes that yields ``target_wpm`` NET.

    Each typo costs two extra keystrokes (the wrong key and a Backspace), so the raw
    keystroke rate is the net rate times ``1 + 2 * typo_rate``.
    """
    net_chars_per_second = profile.target_wpm * 5 / 60
    return 1.0 / (net_chars_per_second * (1 + 2 * profile.typo_rate))


def next_keystroke_delay(profile: BotProfile, rng: random.Random) -> float:
    """One jittered interval: mean * uniform(1 - 15%, 1 + 15%)."""
    return mean_keystroke_interval(profile) * rng.uniform(1 - JITTER, 1 + JITTER)


def next_curse_delay(profile: BotProfile, rng: random.Random) -> Optional[float]:
    """Seconds until the next cast (about ``curse_interval``, +-15%), or None if never."""
    if profile.curse_interval is None:
        return None
    return profile.curse_interval * rng.uniform(1 - JITTER, 1 + JITTER)


def wrong_key(expected: str, rng: random.Random) -> str:
    """A key that differs from ``expected``: a QWERTY neighbour when there is one."""
    neighbours = sorted(typing_engine.QWERTY_ADJACENT.get(expected.lower(), ()))
    if neighbours:
        k = rng.choice(neighbours)
        return k.upper() if expected.isupper() else k
    return "e" if expected.lower() != "e" else "a"


def choose_key(
    passage: str,
    buffer_len: int,
    correct_prefix: int,
    armed_character: Optional[str],
    shifted: Collection[int],
    rng: random.Random,
    typo_rate: float,
) -> Optional[str]:
    """Next key a bot presses, or None when the text is complete.

    * mistakes / placeholders in the buffer (``buffer_len > correct_prefix``): BACKSPACE
    * a pending Double Tap pair: the armed character again
    * otherwise the expected character, or with ``typo_rate`` a wrong neighbour key
    """
    if buffer_len > correct_prefix:
        return typing_engine.BACKSPACE_KEY
    if armed_character:
        return armed_character
    if buffer_len >= len(passage):
        return None
    expected = typing_engine.expected_char(passage, buffer_len, shifted)
    if rng.random() < typo_rate:
        return wrong_key(expected, rng)
    return expected
