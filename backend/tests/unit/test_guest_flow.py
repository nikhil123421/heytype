"""Guests are in-memory only (zero DB writes) and a full vs-AI match ends with a ranked bot row."""

from __future__ import annotations

import asyncio
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone

import pytest

from app.config import GameConfig
from app.domain.ai import is_bot_id
from app.domain.power_engine import ActivationRequest
from app.services.ai_service import AiService
from app.services.auth_service import AuthService
from app.services.economy_service import (
    EconomyError,
    EconomyService,
    TimedClosedMatchResult,
    TimedPlayerMatchResult,
)
from app.services.guest_store import GuestStore, is_guest_id
from app.services.match_service import KeystrokeRequest, MatchService
from app.services.power_service import PowerService
from app.services.room_service import RoomService

from .test_power_service import MATCH_ID, P2, make_room

PASSAGES = [(f"p{i:02d}", (f"w{i:02d} " * 63)[:249] + "x") for i in range(20)]
NOW = datetime(2025, 1, 1, 12, 0, tzinfo=timezone.utc)


class NoWriteConn:
    """Reads return nothing; any write (or transaction) fails the test."""

    def __init__(self, log: list[str]) -> None:
        self.log = log

    def _read(self, sql: str) -> None:
        self.log.append(sql)
        assert sql.lstrip().upper().startswith("SELECT"), f"database write for a guest: {sql}"

    async def fetchrow(self, sql, *a):
        self._read(sql)
        return None

    async def fetch(self, sql, *a):
        self._read(sql)
        return []

    async def fetchval(self, sql, *a):
        self._read(sql)
        return None

    async def execute(self, sql, *a):
        raise AssertionError(f"database write for a guest: {sql}")

    def transaction(self, **kw):
        raise AssertionError("transaction opened for a guest")


class NoWritePool:
    def __init__(self) -> None:
        self.log: list[str] = []

    @asynccontextmanager
    async def acquire(self):
        yield NoWriteConn(self.log)


class Recorder:
    def __init__(self) -> None:
        self.events: list[tuple[str, str, dict]] = []

    async def __call__(self, room_code, name, payload, recipients=None):
        self.events.append((room_code, name, payload))

    def payloads(self, name):
        return [e[2] for e in self.events if e[1] == name]


async def test_guest_purchase_activation_and_reward_touch_no_database_writes():
    pool = NoWritePool()
    cfg = GameConfig.defaults()
    auth = AuthService(pool, "k" * 32, cfg)
    guest, token = await auth.create_guest("Guesty_1")  # only a SELECT for the name check
    assert is_guest_id(guest.player_id) and guest.coin_balance == 300
    assert (await auth.authenticate(token)) is guest
    economy = EconomyService(pool, cfg, lambda pid: False, guests=auth.guests)

    # purchase: 2 x PHANTOM_FINGERS at 100 each, idempotent replay does not charge again
    out = await economy.purchase(guest.player_id, "purchase-id-0000001", "PHANTOM_FINGERS", 2)
    assert out.coin_balance == 100 and out.inventory["PHANTOM_FINGERS"] == 2 and not out.replayed
    again = await economy.purchase(guest.player_id, "purchase-id-0000001", "PHANTOM_FINGERS", 2)
    assert again.replayed and again.coin_balance == 100
    with pytest.raises(EconomyError) as ei:
        await economy.purchase(guest.player_id, "purchase-id-0000002", "BLOOD_TAX", 1)  # 200 > 100
    assert ei.value.code == "insufficient_balance"
    shop = await economy.get_shop(guest.player_id)
    assert shop.coin_balance == 100 and shop.inventory["PHANTOM_FINGERS"] == 2

    # activation by the guest as caster in a real room: charge comes from memory
    room = make_room([guest.player_id, P2])
    room.current_match.loadout_snapshots = {guest.player_id: ("PHANTOM_FINGERS",), P2: ()}
    cfg2 = GameConfig.defaults()
    ms = MatchService(cfg2, None, Recorder(), lambda: 3.0)
    ms.register_room(room)
    await ms.begin_racing(room.room_code)
    ps = PowerService(ms, pool, cfg2, to_epoch_ms=lambda t: int(t * 1000), guests=auth.guests)
    res = await ps.activate(
        room.room_code, guest.player_id,
        ActivationRequest(room.current_match.match_id, "req-00000001", "PHANTOM_FINGERS", P2),
    )
    assert res["ok"] is True, res
    assert auth.guests.charges(guest.player_id, "PHANTOM_FINGERS") == 1
    await ms.unregister_room(room.room_code)

    # reward: guest wins a closed match, paid in memory (participation 40 + win 120 + accuracy 40)
    result = TimedClosedMatchResult(
        match_id=uuid.uuid4(), room_code="ABCDEF", passage_ids=["p00"], winner_id=None,
        started_at=NOW, closed_at=NOW, duration_seconds=60, stream_length=3700, players=[],
        guest_players=[TimedPlayerMatchResult(guest.player_id, 1, "FINISHED", 300, 300, 300)],
        guest_winner_id=guest.player_id,
    )
    closed = await economy.close_and_pay(result)
    assert closed.persisted and closed.payment is None
    assert sorted((r.reward_type, r.granted) for r in closed.guest_rewards) == [
        ("accuracy_bonus", 40), ("participation", 40), ("win", 120)
    ]
    assert guest.coin_balance == 300
    assert all(s.lstrip().upper().startswith("SELECT") for s in pool.log)


async def test_full_ai_match_reaches_results_with_ranked_bot_row_and_guest_reward():
    pool = NoWritePool()
    cfg = GameConfig.from_mapping({"match_duration_seconds": 3, "min_stream_length": 200})
    guests = GuestStore()
    guest = guests.create("Racer_1", "hash", 300)
    rec = Recorder()
    economy = EconomyService(pool, cfg, lambda pid: False, guests=guests)
    ms = MatchService(cfg, economy, rec, to_epoch_ms=lambda t: int(t * 1000))
    ps = PowerService(ms, pool, cfg, to_epoch_ms=lambda t: int(t * 1000), guests=guests)

    async def owned(pid):
        g = guests.get(pid)
        return dict(g.inventory) if g else {}

    rs = RoomService(
        ms, cfg, rec, passages=lambda: PASSAGES, to_epoch_ms=lambda t: int(t * 1000),
        countdown_seconds=0.05, inventory_lookup=owned,
    )
    ai = AiService(rs, ms, ps, start_delay=0.01)
    try:
        view = await ai.start_ai_match(guest.player_id, guest.username, "sid-1", "MEDIUM")
        code = view["room_code"]
        room = rs.registry.rooms[code]
        bot_id = next(pid for pid, m in room.members.items() if m.is_bot)
        assert is_bot_id(bot_id)

        async def until(pred, timeout=10.0):
            end = asyncio.get_running_loop().time() + timeout
            while not pred():
                assert asyncio.get_running_loop().time() < end, "timed out"
                await asyncio.sleep(0.02)

        await until(lambda: room.current_match is not None and room.state.value == "RACING")
        match = room.current_match
        for seq, ch in enumerate(match.passage_text[:40], start=1):  # the human types 40 chars at once
            await ms.submit_keystroke(
                code, KeystrokeRequest(guest.player_id, match.match_id, f"k-{seq}", seq, ch)
            )

        def paid():
            return any(
                p["players"] and any(r["player_id"] == guest.player_id and r["coins_granted"] is not None
                                     for r in p["players"])
                for p in rec.payloads("match_results")
            )

        await until(paid)
        final = [p for p in rec.payloads("match_results")][-1]
        rows = {r["player_id"]: r for r in final["players"]}
        assert set(rows) == {guest.player_id, bot_id}
        bot_row, human_row = rows[bot_id], rows[guest.player_id]
        assert bot_row["is_bot"] is True and isinstance(bot_row["rank"], int)
        assert {bot_row["rank"], human_row["rank"]} == {1, 2}
        assert bot_row["coins_granted"] == 0 and bot_row["correct_chars"] > 0  # the bot really typed
        assert human_row["rank"] == 1 and final["winner_id"] == guest.player_id
        assert final["mode"] == "AI" and final["ai_difficulty"] == "MEDIUM"
        # AI MEDIUM table: participation 5 + win 15 + accuracy 5
        assert human_row["coins_granted"] == 25 and guest.coin_balance == 325
        assert rec.payloads("winner_declared")
        assert all(s.lstrip().upper().startswith("SELECT") for s in pool.log)
    finally:
        await ai.shutdown()
        await rs.shutdown()
        for c in list(rs.registry.rooms):
            await ms.unregister_room(c)
        await ms.drain()
    assert not ai._tasks and not ai._starters
