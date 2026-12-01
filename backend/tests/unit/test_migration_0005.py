"""Static checks of migrations/0005_timed_matches.sql (no database required)."""

from __future__ import annotations

from pathlib import Path

SQL = (Path(__file__).resolve().parents[2] / "migrations" / "0005_timed_matches.sql").read_text(
    encoding="utf-8"
)


def test_adds_columns_idempotently() -> None:
    assert "ADD COLUMN IF NOT EXISTS duration_seconds INTEGER NOT NULL DEFAULT 120" in SQL
    assert "ADD COLUMN IF NOT EXISTS passage_ids TEXT[];" in SQL
    assert "ADD COLUMN IF NOT EXISTS correct_chars INTEGER NOT NULL DEFAULT 0" in SQL


def test_named_checks_guarded_by_pg_constraint() -> None:
    assert "matches_duration_seconds_positive CHECK (duration_seconds > 0)" in SQL
    assert "match_players_correct_chars_nonnegative CHECK (correct_chars >= 0)" in SQL
    assert SQL.count("FROM pg_constraint") == 2


def test_no_destructive_or_security_statements() -> None:
    upper = SQL.upper()
    for word in ("DROP ", "CREATE POLICY", "ROW LEVEL SECURITY", "GRANT "):
        assert word not in upper
