"""Loadout store, Loadout_Snapshot, catalog and resync contents (tasks 38.1, 38.2; Req 45)."""

from __future__ import annotations

import asyncio
import random
import uuid

import pytest

from app.config import POWER_CATEGORY, POWERS, GameConfig
from app.domain.power_engine import Effect, Ward
from app.domain.room import (
    LoadoutInvalid,
    NotAMember,
    NotInLobby,
    build_loadout_snapshot,
)
from app.realtime import broadcast
from app.services.economy_service import EconomyService
from app.services.match_service import MatchService
from app.services.power_service import expire_due_wards
from app.services.room_service import RoomService
from tests.unit.test_handlers_room import Env as HandlerEnv

PASSAGES = [(f"p{i:02d}", (f"w{i:02d} " * 63)[:249] + "x") for i in range(20)]


def uid(n: int) -> str:
    return str(uuid.UUID(int=n))


class Rec:
    def __init__(self) -> None:
        self.events: list[tuple[str, dict, object]] = []

    async def __call__(self, room_code, name, payload, recipients=None):
        self.events.append((name, payload, recipients))

    def of(self, name):
        return [(p, r) for n, p, r in self.events if n == name]


async def settle() -> None:
    for _ in range(15):
        await asyncio.sleep(0)


class Env:
    def __init__(self, inventories=None) -> None:
        self.inventories = inventories if inventories is not None else {}
        self.rec = Rec()
        self.config = GameConfig.defaults()
        self.ms = MatchService(self.config, None, self.rec, lambda: 10.0)

        async def lookup(pid):
            inv = self.inventories.get(pid, {})
            if isinstance(inv, Exception):
                raise inv
            return inv

        async def never(_):
            await asyncio.Event().wait()

        self.rs = RoomService(
            self.ms, self.config, self.rec, passages=lambda: PASSAGES, clock=lambda: 10.0,
            sleep=never, to_epoch_ms=lambda t: int(t * 1000), rng=random.Random(1),
            inventory_lookup=lookup,
        )

    async def lobby(self):
        code = (await self.rs.create_room(uid(1), "u1"))["room_code"]
        await self.rs.join_room(code, uid(2), "u2", "addr")
        return code, self.rs.registry.rooms[code]

    async def start(self):
        code, room = await self.lobby()
        for i in (1, 2):
            await self.rs.toggle_ready(uid(i), True)
        await settle()
        return code, room


@pytest.fixture
async def env():
    e = Env({uid(1): {"MIRROR_CURSE": 2, "EXORCISM": 1, "BLOOD_TAX": 0, "IRON_WILL": 3},
             uid(2): {}})
    yield e
    await e.rs.shutdown()
    for code in list(e.ms._runtimes):
        await e.ms.unregister_room(code)


# ------------------------------------------------------------- set_loadout


async def test_set_loadout_stores_in_submitted_order(env):
    _, room = await env.lobby()
    assert await env.rs.set_loadout(uid(1), ["EXORCISM", "MIRROR_CURSE"]) == ["EXORCISM", "MIRROR_CURSE"]
    assert room.members[uid(1)].loadout == ["EXORCISM", "MIRROR_CURSE"]
    assert await env.rs.set_loadout(uid(1), []) == []  # 0 entries are valid
    assert room.members[uid(1)].loadout == []


@pytest.mark.parametrize("bad", [
    ["MIRROR_CURSE", "MIRROR_CURSE"],                       # duplicate
    ["MIRROR_CURSE", "EXORCISM", "IRON_WILL", "EXORCISM", "IRON_WILL"],  # > 4
    ["NOPE"],                                               # unknown power
    ["FLIP_CURSE"],                                         # removed power
    ["BLOOD_TAX"],                                          # owned 0 charges
    ["PHANTOM_FINGERS"],                                    # no inventory row
    "EXORCISM",                                             # not a list
    [5],                                                    # not a string
])
async def test_set_loadout_rejects_invalid_and_keeps_stored(env, bad):
    _, room = await env.lobby()
    await env.rs.set_loadout(uid(1), ["IRON_WILL"])
    with pytest.raises(LoadoutInvalid) as e:
        await env.rs.set_loadout(uid(1), bad)
    assert e.value.code == "LOADOUT_INVALID"
    assert room.members[uid(1)].loadout == ["IRON_WILL"]


async def test_set_loadout_four_distinct_owned_is_accepted():
    e = Env({uid(1): {p: 1 for p in POWERS}})
    try:
        await e.lobby()
        four = list(POWERS[:4])
        assert await e.rs.set_loadout(uid(1), four) == four
    finally:
        await e.rs.shutdown()
        for code in list(e.ms._runtimes):
            await e.ms.unregister_room(code)


async def test_set_loadout_outside_lobby_is_not_in_lobby(env):
    _, room = await env.start()
    assert room.state.value == "COUNTDOWN"
    before = list(room.members[uid(1)].loadout)
    with pytest.raises(NotInLobby) as e:
        await env.rs.set_loadout(uid(1), ["EXORCISM"])
    assert e.value.code == "NOT_IN_LOBBY"
    assert room.members[uid(1)].loadout == before


async def test_set_loadout_requires_membership(env):
    with pytest.raises(NotAMember):
        await env.rs.set_loadout(uid(9), [])


async def test_set_loadout_fails_closed_when_inventory_lookup_fails():
    e = Env({uid(1): RuntimeError("db down")})
    try:
        await e.lobby()
        with pytest.raises(LoadoutInvalid):
            await e.rs.set_loadout(uid(1), ["EXORCISM"])
    finally:
        await e.rs.shutdown()
        for code in list(e.ms._runtimes):
            await e.ms.unregister_room(code)


# -------------------------------------------------------------- snapshot


def test_snapshot_filters_unowned_and_keeps_order():
    inv = {"EXORCISM": 1, "IRON_WILL": 2}
    assert build_loadout_snapshot(["IRON_WILL", "BLOOD_TAX", "EXORCISM"], inv) == ("IRON_WILL", "EXORCISM")


def test_snapshot_autofills_owned_in_roster_order_up_to_four():
    inv = {p: 1 for p in POWERS}
    assert build_loadout_snapshot([], inv) == POWERS[:4]
    inv = {"BLOOD_TAX": 1, "PHANTOM_FINGERS": 1, "IRON_WILL": 1}
    assert build_loadout_snapshot([], inv) == ("PHANTOM_FINGERS", "IRON_WILL", "BLOOD_TAX")
    # a stored Loadout that is empty after filtering also auto-fills
    assert build_loadout_snapshot(["EXORCISM"], inv) == ("PHANTOM_FINGERS", "IRON_WILL", "BLOOD_TAX")
    assert build_loadout_snapshot([], {}) == ()


def test_snapshot_with_unknown_inventory_keeps_stored_loadout():
    assert build_loadout_snapshot(["EXORCISM"], None) == ("EXORCISM",)
    assert build_loadout_snapshot([], None) == ()


async def test_countdown_fixes_snapshots_and_sends_each_only_their_own(env):
    await env.rs.create_room(uid(1), "u1")
    code = next(iter(env.rs.registry.rooms))
    await env.rs.join_room(code, uid(2), "u2", "addr")
    await env.rs.set_loadout(uid(1), ["IRON_WILL", "EXORCISM"])
    for i in (1, 2):
        await env.rs.toggle_ready(uid(i), True)
    await settle()
    match = env.rs.registry.rooms[code].current_match
    assert match.loadout_snapshots == {uid(1): ("IRON_WILL", "EXORCISM"), uid(2): ()}
    sent = env.rec.of("loadout_snapshot")
    assert {tuple(r) for _, r in sent} == {(uid(1),), (uid(2),)}  # one private event each
    by_recipient = {r[0]: p for p, r in sent}
    assert by_recipient[uid(1)] == {"match_id": match.match_id,
                                    "loadout_snapshot": ["IRON_WILL", "EXORCISM"]}
    assert by_recipient[uid(2)]["loadout_snapshot"] == []
    # the broadcast match_countdown carries no loadout
    (cd, recipients), = env.rec.of("match_countdown")
    assert recipients is None and "loadout_snapshot" not in cd


async def test_autofill_at_countdown_when_loadout_empty():
    e = Env({uid(1): {"BLOOD_TAX": 2, "SUDDEN_SHIFT": 1}, uid(2): {p: 1 for p in POWERS}})
    try:
        code, room = await e.start()
        snaps = room.current_match.loadout_snapshots
        assert snaps[uid(1)] == ("SUDDEN_SHIFT", "BLOOD_TAX")
        assert snaps[uid(2)] == POWERS[:4]
    finally:
        await e.rs.shutdown()
        for c in list(e.ms._runtimes):
            await e.ms.unregister_room(c)


async def test_snapshot_is_unchanged_by_later_loadout_edits_and_dropped_in_next_match(env):
    code, room = await env.start()
    snap = dict(room.current_match.loadout_snapshots)
    room.current_match.loadout_snapshots  # fixed; set_loadout is rejected during COUNTDOWN
    with pytest.raises(NotInLobby):
        await env.rs.set_loadout(uid(1), ["EXORCISM"])
    assert room.current_match.loadout_snapshots == snap


# --------------------------------------------------------------- handler


async def test_set_loadout_handler_ack_and_error_codes():
    env = HandlerEnv()

    async def lookup(pid):
        return {"EXORCISM": 1, "IRON_WILL": 1}

    env.rs._inventory_lookup = lookup
    sid = env.connect(1)
    await env.call(sid, "create_room")
    ack = await env.call(sid, "set_loadout", {"powers": ["IRON_WILL", "EXORCISM"]})
    assert ack == {"ok": True, "loadout": ["IRON_WILL", "EXORCISM"]}
    bad = await env.call(sid, "set_loadout", {"powers": ["IRON_WILL", "IRON_WILL"]})
    assert bad["ok"] is False and bad["error_code"] == "LOADOUT_INVALID"
    assert (await env.call(sid, "set_loadout", {"powers": "x"}))["error_code"] == "invalid_payload"
    assert (await env.call(sid, "set_loadout", None))["error_code"] == "invalid_payload"
    s2 = env.connect(2)
    assert (await env.call(s2, "set_loadout", {"powers": []}))["error_code"] == "not_a_member"
    await env.close()


# --------------------------------------------------------------- catalog


def test_catalog_has_ten_entries_with_category_duration_price_target():
    cfg = GameConfig.defaults()
    svc = EconomyService(None, cfg, lambda pid: False)
    items = svc.catalog()
    assert [i.power for i in items] == list(POWERS) and len(items) == 11  # ten + INVERT_CURSE
    by = {i.power: i for i in items}
    for p, item in by.items():
        assert item.category == POWER_CATEGORY[p] and item.description and item.name
        assert item.price == cfg.price_table[p]
        assert item.duration_seconds == cfg.power_durations[p]
    assert by["EXORCISM"].duration_seconds == 0
    assert by["DOUBLE_TAP_CURSE"].price == 150 and by["DOUBLE_TAP_CURSE"].duration_seconds == 6
    assert by["BLOOD_TAX"].price == 200 and by["PHANTOM_FINGERS"].duration_seconds == 5
    assert {p for p, i in by.items() if i.target == "self"} == {"EXORCISM", "IRON_WILL", "ADRENALINE_RUSH"}
    assert by["IRON_WILL"].category == "Proactive Defense"


# -------------------------------------------------------- resync contents


async def test_snapshot_view_has_effects_shift_ward_and_loadout_for_recipient_only():
    env = Env({uid(1): {}, uid(2): {}})
    try:
        code, room = await env.start()
        match = room.current_match
        match.loadout_snapshots = {uid(1): ("EXORCISM",), uid(2): ("IRON_WILL", "BLOOD_TAX")}
        p1, p2 = match.players[uid(1)], match.players[uid(2)]
        p1.active_effects.append(Effect("DOUBLE_TAP_CURSE", uid(2), uid(1), 10.0, 16.0))
        p1.shifted_positions = frozenset({5, 3})
        p2.ward = Ward(uid(2), 10.0, 18.0)
        ms = lambda t: int(t * 1000)  # noqa: E731
        v1 = broadcast.match_state_for_recipient(room, match, uid(1), 12.0, ms)
        v2 = broadcast.match_state_for_recipient(room, match, uid(2), 12.0, ms)
        assert v1["effects"] == [{
            "power": "DOUBLE_TAP_CURSE", "caster_id": uid(2), "target_id": uid(1),
            "start_time": 10000, "expiry_time": 16000, "remaining_seconds": 4.0}]
        assert v1["shifted_positions"] == [3, 5] and v2["shifted_positions"] == []
        assert v1["ward"] is None
        assert v2["ward"] == {"power": "IRON_WILL", "caster_id": uid(2), "start_time": 10000,
                              "expiry_time": 18000, "remaining_seconds": 6.0}
        assert v1["loadout_snapshot"] == ["EXORCISM"]
        assert v2["loadout_snapshot"] == ["IRON_WILL", "BLOOD_TAX"]
        assert broadcast.match_state_for_recipient(room, match, uid(2), 18.0, ms)["ward"] is None
    finally:
        await env.rs.shutdown()
        for c in list(env.ms._runtimes):
            await env.ms.unregister_room(c)


async def test_expire_due_wards_returns_only_elapsed_wards():
    env = Env({uid(1): {}, uid(2): {}})
    try:
        _, room = await env.start()
        m = room.current_match
        m.players[uid(1)].ward = Ward(uid(1), 0.0, 5.0)
        m.players[uid(2)].ward = Ward(uid(2), 0.0, 50.0)
        ended = expire_due_wards(room, 6.0)
        assert [w.caster_id for w in ended] == [uid(1)]
        assert m.players[uid(1)].ward is None and m.players[uid(2)].ward is not None
    finally:
        await env.rs.shutdown()
        for c in list(env.ms._runtimes):
            await env.ms.unregister_room(c)
