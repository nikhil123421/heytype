"""Static checks of migrations/0006_more_passages.sql (no database required)."""

from __future__ import annotations

import re
from pathlib import Path

DIR = Path(__file__).resolve().parents[2] / "migrations"
SQL6 = (DIR / "0006_more_passages.sql").read_text(encoding="utf-8")
SQL2 = (DIR / "0002_seed.sql").read_text(encoding="utf-8")

_ROW = re.compile(r"^\('(p\d+)', '((?:[^']|'')*)'\)", re.MULTILINE)


def _rows(sql: str) -> dict[str, str]:
    return {pid: text.replace("''", "'") for pid, text in _ROW.findall(sql)}


def test_adds_p23_to_p26() -> None:
    assert list(_rows(SQL6)) == ["p23", "p24", "p25", "p26"]
    assert "ON CONFLICT (passage_id) DO NOTHING" in SQL6


def test_passages_are_valid() -> None:
    for text in _rows(SQL6).values():
        assert 150 <= len(text) <= 300
        assert all(32 <= ord(c) <= 126 for c in text)
        assert "  " not in text and text == text.strip()


def test_combined_library() -> None:
    combined = {**_rows(SQL2), **_rows(SQL6)}
    assert len(combined) == 26
    assert sum(len(t) for t in combined.values()) >= 4500


def test_no_security_statements() -> None:
    upper = SQL6.upper()
    for word in ("DROP ", "CREATE POLICY", "ROW LEVEL SECURITY", "GRANT "):
        assert word not in upper
