"""Static checks of migrations/0002_seed.sql (no database required)."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from app.config import LEGACY_IGNORED_KEYS, GameConfig

SQL = (Path(__file__).resolve().parents[2] / "migrations" / "0002_seed.sql").read_text(encoding="utf-8")

_STR = r"'((?:[^']|'')*)'"


def _passages() -> list[tuple[str, str]]:
    return [(i, t.replace("''", "'")) for i, t in re.findall(rf"^\({_STR}, {_STR}\)", SQL, re.M)]


def _config() -> list[tuple[str, int]]:
    return [(k, int(v)) for k, v in re.findall(rf"^\({_STR}, '(-?\d+)'::jsonb\)", SQL, re.M)]


def test_at_least_20_distinct_passages() -> None:
    ps = _passages()
    assert len(ps) >= 20
    assert len({t for _, t in ps}) == len(ps)
    assert len({i for i, _ in ps}) == len(ps)


@pytest.mark.parametrize("pid,text", _passages())
def test_passage_format(pid: str, text: str) -> None:
    assert 150 <= len(text) <= 300, pid
    assert all(32 <= ord(c) <= 126 for c in text), pid
    assert "  " not in text
    assert text == text.strip()


def test_app_config_matches_game_config_defaults() -> None:
    defaults = GameConfig.defaults().values
    rows = _config()
    keys = [k for k, _ in rows]
    assert len(keys) == len(set(keys))
    assert keys
    # 0002 seeds the legacy four-Power roster (FLIP_CURSE/FOG_OF_FEAR at 50 Coins, DOUBLE_TAP at
    # 50 Coins/7 s). Migration 0007 (Req 45.42) supersedes those values; this test checks 0002
    # against its own legacy values and every other key against GameConfig.
    legacy_powers = {
        "FLIP_CURSE": (50, 5), "DOUBLE_TAP_CURSE": (50, 7),
        "FOG_OF_FEAR": (50, 5), "PHANTOM_FINGERS": (50, 5),
    }
    legacy = {}
    for p, (price, dur) in legacy_powers.items():
        legacy[f"price.{p}"], legacy[f"duration.{p}"] = price, dur
    # Migration 0008 (economy rebalance) supersedes the 0002 price/reward values; it must match GameConfig.
    sql8 = (Path(__file__).resolve().parents[2] / "migrations" / "0008_economy_ai.sql").read_text(encoding="utf-8")
    superseded = {k: int(v) for k, v in re.findall(r"\('([\w.]+)','(-?\d+)'::jsonb\)", sql8)}
    assert superseded and all(defaults[k] == v for k, v in superseded.items())
    for k, v in rows:
        if k in superseded:
            continue
        if k in LEGACY_IGNORED_KEYS:  # superseded first-to-finish keys (Req 43.14)
            continue
        if k in legacy:
            assert v == legacy[k], k
            continue
        assert k in defaults, k
        assert v == defaults[k], k
    for p in legacy_powers:
        assert f"price.{p}" in keys
    for k in ("reward.starting_balance", "reward.participation", "reward.win", "reward.accuracy_bonus"):
        assert k in keys


def test_inserts_are_idempotent() -> None:
    assert len(re.findall(r"^ON CONFLICT \(\w+\) DO NOTHING;", SQL, re.M)) == 2
