"""Static checks of migrations/0003_match_player_entitlements.sql (no database required)."""

from __future__ import annotations

from pathlib import Path

SQL = (
    Path(__file__).resolve().parents[2] / "migrations" / "0003_match_player_entitlements.sql"
).read_text(encoding="utf-8")


def test_adds_entitled_rewards_column_to_match_players():
    assert "ALTER TABLE match_players" in SQL
    assert "ADD COLUMN entitled_rewards TEXT[] NOT NULL DEFAULT '{}'" in SQL


def test_restricts_values_and_leaves_rls_untouched():
    for t in ("participation", "win", "accuracy_bonus"):
        assert f"'{t}'" in SQL
    assert "DISABLE ROW LEVEL SECURITY" not in SQL.upper()
    assert "CREATE POLICY" not in SQL.upper()
