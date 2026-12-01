"""Static checks of migrations/0001_init.sql (no database available)."""

import re
from pathlib import Path

import pytest

SQL = (Path(__file__).resolve().parents[2] / "migrations" / "0001_init.sql").read_text(
    encoding="utf-8"
)
CODE = "\n".join(line.split("--")[0] for line in SQL.splitlines())  # strip comments

TABLES = [
    "players",
    "inventory",
    "transaction_ledger",
    "purchases",
    "matches",
    "match_players",
    "passages",
    "app_config",
]


def _table_body(name: str) -> str:
    m = re.search(rf"CREATE TABLE {name} \((.*?)\n\);", CODE, re.S)
    assert m, f"table {name} missing"
    return m.group(1)


@pytest.mark.parametrize("table", TABLES)
def test_table_exists_with_rls_enabled(table):
    _table_body(table)
    assert re.search(
        rf"ALTER TABLE {table}\s+ENABLE ROW LEVEL SECURITY;", CODE
    ), f"RLS not enabled on {table}"


def test_no_policies_defined():
    assert not re.search(r"CREATE\s+POLICY", CODE, re.I)


def test_anon_and_authenticated_revoked_and_never_granted():
    assert "'anon'" in CODE and "'authenticated'" in CODE
    assert "REVOKE ALL ON TABLE" in CODE
    assert not re.search(r"\bGRANT\b", CODE, re.I)


def test_non_negative_checks():
    assert "coin_balance    BIGINT NOT NULL DEFAULT 0 CHECK (coin_balance >= 0)" in CODE
    assert "CHECK (charges >= 0 AND charges <= 99)" in CODE
    assert "CHECK (requested_amount >= 0)" in CODE
    assert "CHECK (granted_amount >= 0)" in CODE


def test_ledger_reference_key_unique():
    assert re.search(r"reference_key\s+TEXT NOT NULL UNIQUE", _table_body("transaction_ledger"))


def test_purchases_unique_per_player_and_id_format():
    body = _table_body("purchases")
    assert "PRIMARY KEY (player_id, purchase_id)" in body
    assert "'^[A-Za-z0-9_-]{16,64}$'" in body
    assert "quantity BETWEEN 1 AND 10" in re.sub(r"\s+", " ", body)


def test_player_uniqueness_constraints():
    body = _table_body("players")
    assert "UNIQUE (username_lower)" in body
    assert "UNIQUE (token_hash)" in body
    assert "'^[A-Za-z0-9_]{3,16}$'" in body


def test_matches_payment_status_and_indexes():
    assert "payment_status IN ('UNPAID','PAID')" in _table_body("matches")
    assert "idx_matches_unpaid" in CODE
    assert "idx_ledger_player_created" in CODE
    assert "idx_match_players_player" in CODE
