"""Text_Stream construction for timed Matches (pure, no I/O; Requirement 43.2, 43.3).

A Text_Stream is built from unique random Passages joined by single spaces until
its length reaches ``min_length``. Each Passage is at most 300 characters, so the
result is between ``min_length`` and ``min_length + 300`` characters long.
"""

from __future__ import annotations

import random
from typing import Sequence


class LibraryTooShort(ValueError):
    """The Passage_Library cannot supply a stream of ``min_length`` characters."""


def total_length(passages: Sequence[tuple[str, str]]) -> int:
    """Length of all Passages joined by single spaces."""
    if not passages:
        return 0
    return sum(len(text) for _, text in passages) + len(passages) - 1


def check_library(passages: Sequence[tuple[str, str]], min_length: int) -> None:
    """Raise ``LibraryTooShort`` if the whole library is shorter than ``min_length``."""
    if total_length(passages) < min_length:
        raise LibraryTooShort("passage library is shorter than min_stream_length")


def build_text_stream(
    passages: Sequence[tuple[str, str]], rng: random.Random, min_length: int
) -> tuple[list[str], str]:
    """Return ``(passage_ids, text)``: shuffled unique Passages joined by ``" "``."""
    check_library(passages, min_length)
    pool = list(passages)
    rng.shuffle(pool)
    ids: list[str] = []
    text = ""
    for pid, ptext in pool:
        text = f"{text} {ptext}" if ids else ptext
        ids.append(pid)
        if len(text) >= min_length:
            break




    return ids, text


build_stream = build_text_stream  # still used by domain/room.py until task 22.5
