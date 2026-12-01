"""Unit tests for the power service (task 10.3)."""

from __future__ import annotations

import asyncio
import random
import uuid

import pytest

from app.config import GameConfig
from app.domain.match import mark_dnf
from app.domain.power_engine import ActivationRequest, Effect
from app.domain.room import RoomRegistry
from app.services.match_service import MatchService
from app.services.power_service import (
    PowerService,
    clear_room_effects,
    expire_due_effects,
)

P1 = str(uuid.UUID(int=1))
P2 = str(uuid.UUID(int=2))
P3 = str(uuid.UUID(int=3))
MATCH_ID = str(uuid.UUID(int=99))
FLIP, DT, FOG, PF = "FLIP_CURSE", "DOUBLE_TAP_CURSE", "FOG_OF_FEAR", "PHANTOM_FINGERS"


class Clock:
    def __init__(self, t: float = 3.0) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


class Log:
    def __init__(self) -> None:
        self.entries: list[tuple] = []


class Notifier:
    def __init__(self, log: Log) -> None:
        self.log = log
        self.events: list[tuple[str, dict]] = []

    async def __call__(self, room_code, name, payload, recipients=None):
        self.events.append((name, payload))
        self.log.entries.append(("broadcast", name))


class FakeInventory:
    def __init__(self, log: Log, charges: dict) -> None:
        self.log = log
        self.charges = charges  # (player uuid, power) -> int
        self.fail_deduct = False
        self.stale_read = False  # read says 1, but the guarded deduct finds none

    async def get_charges(self, conn, player_id, power):
        if self.stale_read:
            return 1
        return self.charges.get((player_id, power), 0)

    async def deduct_one_charge(self, conn, player_id, power):
        if self.fail_deduct:
            raise RuntimeError("db down")
        n = self.charges.get((player_id, power), 0)
        if n < 1:
            return None
        self.charges[(player_id, power)] = n - 1
        self.log.entries.append(("deduct", power))
        return n - 1


class _Ctx:
    def __init__(self, v=None):
        self.v = v

    async def __aenter__(self):
        return self.v

    async def __aexit__(self, *a):
        return False


class FakeConn:
    def transaction(self, **kw):
        return _Ctx()


class FakePool:
    def acquire(self):
        return _Ctx(FakeConn())


def deducts(log: Log) -> list:
    return [e for e in log.entries if e[0] == "deduct"]


def make_room(players):
    reg = RoomRegistry(code_generator=lambda: "ABCDEF")
    room = reg.create_room(players[0], "u1", 0.0)
    for i, p in enumerate(players[1:], start=2):
        reg.join_room("ABCDEF", p, f"u{i}", float(i))
    for m in room.members.values():
        m.ready = True
        m.sid = f"sid-{m.player_id[-1]}"
    room.start_countdown(0.0, [("p1", "ab")], random.Random(0), new_match_id=lambda: MATCH_ID)
    return room


async def setup(players=(P1, P2), charges=None, racing=True, clock=None):
    clock = clock or Clock(3.0)
    log = Log()
    notifier = Notifier(log)
    cfg = GameConfig.defaults()
    ms = MatchService(cfg, None, notifier, clock)
    room = make_room(players)
    ms.register_room(room)
    if racing:
        await ms.begin_racing(room.room_code)
    if charges is None:
        charges = {(uuid.UUID(P1), p): 5 for p in (FLIP, DT, FOG, PF)}
    inv = FakeInventory(log, charges)
    notifier.events.clear()  # drop match_started
    log.entries.clear()
    ps = PowerService(ms, FakePool(), cfg, inv, to_epoch_ms=lambda t: int(t * 1000))
    return ps, ms, room, log, notifier, inv, clock


def req(rid, power=FLIP, target=P2, match=MATCH_ID):
    return ActivationRequest(match, rid, power, target)


async def test_success_deducts_then_broadcasts():
    ps, ms, room, log, notifier, inv, clock = await setup()
    out = await ps.activate("ABCDEF", P1, req("req-00001"))
    assert out["ok"] is True
    assert out["start_time"] == 3000 and out["expiry_time"] == 8000
    assert log.entries == [("deduct", FLIP), ("broadcast", "effect_started")]
    assert inv.charges[(uuid.UUID(P1), FLIP)] == 4
    eff = room.current_match.players[P2].active_effects
    assert len(eff) == 1 and eff[0].caster_id == P1 and eff[0].expiry == 8.0
    name, payload = notifier.events[0]
    assert payload["power"] == FLIP and payload["target_id"] == P2
    await ms.unregister_room("ABCDEF")


async def test_rejections_never_deduct():
    ps, ms, room, log, notifier, inv, clock = await setup(
        charges={(uuid.UUID(P1), FLIP): 3, (uuid.UUID(P3), FLIP): 3}, players=(P1, P2, P3)
    )
    m = room.current_match
    cases = [
        (P1, req("r-wrong01", match=str(uuid.UUID(int=5))), "WRONG_MATCH"),
        ("outsider", req("r-notmem1"), "NOT_MEMBER"),
        (P1, req("r-badpow1", power="NOPE"), "INVALID_POWER"),
        (P1, req("r-self001", target=P1), "INVALID_TARGET"),
        (P1, req("r-ghost01", target=str(uuid.UUID(int=77))), "INVALID_TARGET"),
        (P1, req("r-nocharg", power=FOG), "NO_CHARGE"),
    ]
    for pid, r, expected in cases:
        out = await ps.activate("ABCDEF", pid, r)
        assert out == {"ok": False, "reason": expected}, expected
    room.members[P2].sid = None
    assert (await ps.activate("ABCDEF", P1, req("r-discon1")))["reason"] == "TARGET_UNAVAILABLE"
    room.members[P2].sid = "x"
    mark_dnf(m, P3)
    assert (await ps.activate("ABCDEF", P1, req("r-tfinish", target=P3)))["reason"] == "TARGET_UNAVAILABLE"
    mark_dnf(m, P2)
    assert (await ps.activate("ABCDEF", P1, req("r-tdnf001")))["reason"] == "TARGET_UNAVAILABLE"
    assert deducts(log) == []
    assert all(not p.active_effects for p in m.players.values())
    await ms.unregister_room("ABCDEF")


async def test_not_racing_closed_and_caster_states():
    ps, ms, room, log, *_ = await setup(racing=False)
    assert (await ps.activate("ABCDEF", P1, req("r-countdn")))["reason"] == "NOT_RACING"
    await ms.begin_racing("ABCDEF")
    m = room.current_match
    room.close_current_match()
    assert (await ps.activate("ABCDEF", P1, req("r-closed01")))["reason"] == "MATCH_CLOSED"
    assert deducts(log) == []
    await ms.unregister_room("ABCDEF")


async def test_caster_dnf_rejected():
    ps, ms, room, log, *_ = await setup()
    mark_dnf(room.current_match, P1)
    assert (await ps.activate("ABCDEF", P1, req("r-casterd")))["reason"] == "CASTER_DNF"
    assert deducts(log) == []
    await ms.unregister_room("ABCDEF")


async def test_cooldown_starts_only_after_success():
    ps, ms, room, log, notifier, inv, clock = await setup()
    # Rejections (no charge) do not start the cooldown.
    assert (await ps.activate("ABCDEF", P1, req("r-nochg01", power="NOPE")))["ok"] is False
    inv.charges[(uuid.UUID(P1), FOG)] = 0
    assert (await ps.activate("ABCDEF", P1, req("r-nochg02", power=FOG)))["reason"] == "NO_CHARGE"
    assert (await ps.activate("ABCDEF", P1, req("r-succ001")))["ok"] is True
    clock.t = 4.0
    assert (await ps.activate("ABCDEF", P1, req("r-cool001", power=DT)))["reason"] == "COOLDOWN"
    assert len(deducts(log)) == 1
    clock.t = 8.0  # 5 s after the success, not after the rejection
    assert (await ps.activate("ABCDEF", P1, req("r-succ002", power=DT)))["ok"] is True
    assert len(deducts(log)) == 2
    await ms.unregister_room("ABCDEF")


async def test_replay_returns_original_without_second_deduction():
    ps, ms, room, log, notifier, inv, clock = await setup()
    first = await ps.activate("ABCDEF", P1, req("r-replay01"))
    clock.t = 20.0
    again = await ps.activate("ABCDEF", P1, req("r-replay01"))
    assert again == {"ok": False, "reason": "DUPLICATE_REQUEST", "original": first}
    assert len(deducts(log)) == 1
    assert len(room.current_match.players[P2].active_effects) == 1
    assert len(notifier.events) == 1
    # A recorded rejection is replayed as the original rejection too.
    rej = await ps.activate("ABCDEF", P1, req("r-replay02", power="NOPE"))
    again = await ps.activate("ABCDEF", P1, req("r-replay02", power="NOPE"))
    assert again["original"] == rej
    await ms.unregister_room("ABCDEF")


async def test_concurrent_activations_for_last_charge_only_one_succeeds():
    ps, ms, room, log, notifier, inv, clock = await setup(charges={(uuid.UUID(P1), FLIP): 1})
    a, b = await asyncio.gather(
        ps.activate("ABCDEF", P1, req("r-conc0001")),
        ps.activate("ABCDEF", P1, req("r-conc0002")),
    )
    assert sorted([a["ok"], b["ok"]]) == [False, True]
    loser = a if not a["ok"] else b
    assert loser["reason"] in ("COOLDOWN", "NO_CHARGE", "ALREADY_ACTIVE")
    assert len(deducts(log)) == 1
    assert inv.charges[(uuid.UUID(P1), FLIP)] == 0
    await ms.unregister_room("ABCDEF")


async def test_db_guard_reports_no_charge_when_another_room_took_it():
    ps, ms, room, log, notifier, inv, clock = await setup(charges={(uuid.UUID(P1), FLIP): 0})
    inv.stale_read = True
    out = await ps.activate("ABCDEF", P1, req("r-guard001"))
    assert out == {"ok": False, "reason": "NO_CHARGE"}
    assert not room.current_match.players[P2].active_effects
    assert notifier.events == []
    await ms.unregister_room("ABCDEF")


async def test_rate_limit_ten_per_five_seconds():
    ps, ms, room, log, notifier, inv, clock = await setup()
    for i in range(10):
        out = await ps.activate("ABCDEF", P1, req(f"r-rate{i:04d}", power="NOPE"))
        assert out["reason"] == "INVALID_POWER"
    assert (await ps.activate("ABCDEF", P1, req("r-rate9999", power="NOPE")))["reason"] == "RATE_LIMITED"
    clock.t = 8.5  # next window
    assert (await ps.activate("ABCDEF", P1, req("r-rate8888", power="NOPE")))["reason"] == "INVALID_POWER"
    await ms.unregister_room("ABCDEF")


async def test_db_failure_leaves_no_effect_and_no_cooldown():
    ps, ms, room, log, notifier, inv, clock = await setup()
    inv.fail_deduct = True
    out = await ps.activate("ABCDEF", P1, req("r-dbfail01"))
    assert out["ok"] is False and out["error"] == "internal_error"
    mp = room.current_match.players
    assert not mp[P2].active_effects and mp[P1].last_power_activation_at is None
    assert inv.charges[(uuid.UUID(P1), FLIP)] == 5
    assert notifier.events == []
    inv.fail_deduct = False  # same id is reusable: failure was not recorded
    assert (await ps.activate("ABCDEF", P1, req("r-dbfail01")))["ok"] is True
    await ms.unregister_room("ABCDEF")


async def test_effects_removed_on_target_dnf_and_match_close():
    ps, ms, room, log, notifier, inv, clock = await setup(players=(P1, P2, P3))
    m = room.current_match
    await ps.activate("ABCDEF", P1, req("r-end00001", target=P2))
    clock.t = 9.0
    await ps.activate("ABCDEF", P1, req("r-end00002", target=P3))
    assert m.players[P2].active_effects and m.players[P3].active_effects
    mark_dnf(m, P2)
    assert m.players[P2].active_effects == []
    mark_dnf(m, P3)
    assert m.players[P3].active_effects == []
    clock.t = 15.0
    await ps.activate("ABCDEF", P1, req("r-end00003", target=P2))  # target is DNF
    room.close_current_match()
    assert all(p.active_effects == [] for p in m.players.values())
    await ms.unregister_room("ABCDEF")


async def test_effects_kept_on_caster_dnf_and_disconnects():
    ps, ms, room, log, notifier, inv, clock = await setup()
    m = room.current_match
    await ps.activate("ABCDEF", P1, req("r-keep0001"))
    eff = m.players[P2].active_effects[0]
    mark_dnf(m, P1)  # caster goes DNF
    room.members[P1].sid = None  # caster disconnects
    room.members[P2].sid = None  # target disconnects
    assert m.players[P2].active_effects == [eff]
    assert expire_due_effects(room, 5.0) == []
    assert m.players[P2].active_effects == [eff]
    await ms.unregister_room("ABCDEF")


async def test_expire_due_effects_removes_only_expired_and_syncs_armed():
    ps, ms, room, *_ = await setup()
    m = room.current_match
    p2 = m.players[P2]
    old = Effect(DT, P1, P2, 3.0, 6.0)
    live = Effect(FOG, P1, P2, 3.0, 12.0)
    p2.active_effects.extend([old, live])
    from dataclasses import replace
    p2.typing = replace(p2.typing, armed_character="a", dt_was_active=True)
    assert expire_due_effects(room, 5.9) == []
    assert p2.typing.armed_character == "a"
    assert expire_due_effects(room, 6.0) == [old]  # expiry <= now
    assert p2.active_effects == [live]
    assert p2.typing.armed_character is None
    assert expire_due_effects(room, 20.0) == [live]
    assert p2.active_effects == []
    await ms.unregister_room("ABCDEF")


async def test_clear_room_effects_and_lobby_has_none():
    ps, ms, room, *_ = await setup()
    await ps.activate("ABCDEF", P1, req("r-clear001"))
    assert len(clear_room_effects(room)) == 1
    assert room.current_match.players[P2].active_effects == []
    await ms.unregister_room("ABCDEF")


async def test_caster_comes_from_channel_not_payload():
    ps, ms, room, log, notifier, inv, clock = await setup(players=(P1, P2, P3))
    out = await ps.activate_from_payload(
        "ABCDEF",
        P1,
        {
            "match_id": MATCH_ID,
            "activation_request_id": "r-caster01",
            "power": FLIP,
            "target_player_id": P2,
            "caster_id": P3,
            "player_id": P3,
        },
    )
    assert out["ok"] is True
    eff = room.current_match.players[P2].active_effects[0]
    assert eff.caster_id == P1
    assert inv.charges[(uuid.UUID(P1), FLIP)] == 4
    assert room.current_match.players[P1].last_power_activation_at == 3.0
    assert room.current_match.players[P3].last_power_activation_at is None
    await ms.unregister_room("ABCDEF")
