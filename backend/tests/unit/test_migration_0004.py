"""Static checks of migrations/0004_matchmaking_config.sql (no database required)."""

from __future__ import annotations

import re
from pathlib import Path

from app.config import GameConfig

SQL = (Path(__file__).resolve().parents[2] / "migrations" / "0004_matchmaking_config.sql").read_text(
    encoding="utf-8"
)


def test_rows_match_game_config_defaults() -> None:
    rows = re.findall(r"\('([a-z_]+)', '(\d+)'::jsonb\)", SQL)
    assert {k for k, _ in rows} == {
        "match_found_delay_seconds",
        "matchmaking_event_limit",
        "matchmaking_event_window_seconds",
    }
    defaults = GameConfig.defaults().values
    for k, v in rows:
        assert int(v) == defaults[k]


def test_idempotent_and_rls_untouched() -> None:
    assert "ON CONFLICT (key) DO NOTHING" in SQL
    assert "CREATE POLICY" not in SQL.upper()
    assert "DISABLE ROW LEVEL SECURITY" not in SQL.upper()
