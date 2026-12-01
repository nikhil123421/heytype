"""ledger_repo SQL shape checks (no database)."""

from datetime import datetime, timezone
from uuid import uuid4

from app.repositories import ledger_repo


class CaptureConn:
    def __init__(self, value=0):
        self.value = value
        self.calls = []

    async def fetchval(self, sql, *args):
        self.calls.append((sql, args))
        return self.value


async def test_reward_window_sum_casts_parameters():
    # Regression: an untyped "$2 - make_interval(...)" is inferred by Postgres as
    # interval - interval, so "created_at > ..." failed with
    # "operator does not exist: timestamp with time zone > interval" and every
    # reward payment stayed UNPAID.
    conn = CaptureConn(value=35)
    now = datetime.now(timezone.utc)
    pid = uuid4()
    total = await ledger_repo.sum_granted_rewards_in_window(conn, pid, now, 60)
    assert total == 35
    sql, args = conn.calls[0]
    assert "$2::timestamptz" in sql
    assert "entry_type = 'reward'" in sql
    assert args == (pid, now, 60)
