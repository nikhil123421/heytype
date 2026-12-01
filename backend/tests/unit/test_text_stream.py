"""Text_Stream construction and library check (Req 43.2, 43.3)."""

from __future__ import annotations

import random

import pytest

from app.domain.text_stream import LibraryTooShort, build_text_stream, check_library, total_length


def lib(n: int, size: int = 200) -> list[tuple[str, str]]:
    return [(f"p{i}", chr(97 + i % 26) * size) for i in range(n)]


def test_stream_unique_single_spaced_and_bounded() -> None:
    ids, text = build_text_stream(lib(30), random.Random(1), 3700)
    assert 3700 <= len(text) <= 3700 + 300
    assert len(set(ids)) == len(ids)
    assert "  " not in text
    assert len(text) == total_length([p for p in lib(30) if p[0] in ids])


def test_stream_stops_as_soon_as_long_enough() -> None:
    ids, text = build_text_stream(lib(30), random.Random(2), 450)
    assert len(ids) == 3  # 200 + 1 + 200 = 401 < 450 <= 602
    assert len(text) - 201 < 450


def test_check_library_too_short() -> None:
    with pytest.raises(LibraryTooShort):
        check_library(lib(5), 3700)
    with pytest.raises(LibraryTooShort):
        build_text_stream(lib(5), random.Random(0), 3700)
    check_library(lib(19), 3700)  # 19*200 + 18 = 3818


def test_empty_library_too_short() -> None:
    with pytest.raises(LibraryTooShort):
        check_library([], 1)
