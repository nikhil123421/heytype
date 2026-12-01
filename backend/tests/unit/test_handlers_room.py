"""Unit tests for the room handlers and notifier adapter (task 11.2)."""

from __future__ import annotations

import asyncio
import random
import uuid
from types import SimpleNamespace

from app.config import GameConfig
from app.realtime.budget import EventBudget
from app.realtime.handlers_room import (
    RoomHandlerDeps,
    make_notifier,
    register_room_handlers,
)
from app.realtime.server import RealtimeServer
from app.services.match_service import MatchService
from app.services.room_service import RoomService

# 20 distinct 250-character passages: 5,000 characters in total (>= min_stream_length 3,700).
PASSAGES = [(f"p{i:02d}", (f"w{i:02d} " * 63)[:249] + "x") for i in range(20)]


def uid(n: int) -> str:
    return str(uuid.UUID(int=n))


class FakeSio:
    def __init__(self) -> None:
        self.handlers: dict = {}
        self.emitted: list[tuple] = []
        self.rooms: dict[str, set[str]] = {}
        self.environs: dict[str, dict] = {}

    def on(self, event, handler=None):
        self.handlers[event] = handler

    async def emit(self, event, data=None, to=None, room=None):
        self.emitted.append((event, data, to, room))

    async def enter_room(self, sid, room):
        self.rooms.setdefault(room, set()).add(sid)

    async def leave_room(self, sid, room):
        self.rooms.get(room, set()).discard(sid)

    def get_environ(self, sid):
        return self.environs.get(sid)

    async def disconnect(self, sid):
        pass

    def events(self, name):
        return [e for e in self.emitted if e[0] == name]


class Sleep:
    async def __call__(self, delay):
        await asyncio.Event().wait()


async def settle():
    for _ in range(15):
        await asyncio.sleep(0)


class Env:
    def __init__(self, **deps_kw) -> None:
        self.sio = FakeSio()
        self.config = GameConfig.defaults()
        state = SimpleNamespace(game_config=self.config, settings=None, background_jobs=None)
        self.rt = RealtimeServer(self.sio, state, clock=lambda: 0.0)
        notifier = make_notifier(self.sio, lambda: self.rt.channels)
        ms = MatchService(self.config, None, notifier, lambda: 10.0)
        self.rs = RoomService(
            ms, self.config, notifier, passages=lambda: PASSAGES, clock=lambda: 10.0,
            sleep=Sleep(), to_epoch_ms=lambda t: int(t * 1000), rng=random.Random(1),
        )
        register_room_handlers(
            self.rt, RoomHandlerDeps(self.rs, lambda pid: f"user{int(uuid.UUID(pid))}", **deps_kw)
        )

    def connect(self, n: int, sid=None):
        sid = sid or f"sid{n}"
        self.rt.channels.bind(sid, uid(n))
        self.rt._budgets[sid] = EventBudget(0.0, 100, 5)
        return sid

    async def call(self, sid, event, data=None):
        return await self.sio.handlers[event](sid, data)

    async def close(self):
        await self.rs.shutdown()
        await self.rs._ms.shutdown() if hasattr(self.rs._ms, "shutdown") else None


async def test_create_room_acks_and_enters_sio_room():
    env = Env()
    sid = env.connect(1)
    ack = await env.call(sid, "create_room", {})
    assert ack["ok"] is True and ack["room_state"] == "LOBBY"
    code = ack["room_code"]
    assert ack["members"][0]["username"] == "user1" and ack["members"][0]["host"]
    assert env.sio.rooms[code] == {sid}
    await env.close()


async def test_create_twice_returns_already_in_room_with_code():
    env = Env()
    sid = env.connect(1)
    code = (await env.call(sid, "create_room"))["room_code"]
    ack = await env.call(sid, "create_room")
    assert ack["ok"] is False and ack["error_code"] == "already_in_room"
    assert ack["room_code"] == code
    await env.close()


async def test_join_room_success_and_broadcast_to_room():
    env = Env()
    s1, s2 = env.connect(1), env.connect(2)
    code = (await env.call(s1, "create_room"))["room_code"]
    ack = await env.call(s2, "join_room", {"room_code": code.lower()})
    assert ack["ok"] and len(ack["members"]) == 2
    assert env.sio.rooms[code] == {s1, s2}
    states = [e for e in env.sio.events("room_state") if e[3] == code]
    assert states and len(states[-1][1]["members"]) == 2
    await env.close()


async def test_join_errors():
    env = Env()
    s1, s2 = env.connect(1), env.connect(2)
    assert (await env.call(s2, "join_room", {"room_code": "ZZZZZZ"}))["error_code"] == "room_not_found"
    assert (await env.call(s2, "join_room", {"room_code": "x"}))["error_code"] == "room_not_found"
    assert (await env.call(s2, "join_room", {"room_code": 5}))["error_code"] == "invalid_payload"
    assert (await env.call(s2, "join_room", None))["error_code"] == "invalid_payload"
    code = (await env.call(s1, "create_room"))["room_code"]
    # fill room
    for n in (2, 3, 4, 5):
        s = env.connect(n)
        ack = await env.call(s, "join_room", {"room_code": code})
        assert ack["ok"] == (n != 5)
        if n == 5:
            assert ack["error_code"] == "room_full"
    assert env.sio.rooms[code] == {"sid1", "sid2", "sid3", "sid4"}
    await env.close()


async def test_join_while_in_other_room_and_match_in_progress():
    env = Env()
    s1, s2, s3 = env.connect(1), env.connect(2), env.connect(3)
    code1 = (await env.call(s1, "create_room"))["room_code"]
    code2 = (await env.call(s2, "create_room"))["room_code"]
    ack = await env.call(s2, "join_room", {"room_code": code1})
    assert ack["error_code"] == "already_in_room" and ack["room_code"] == code2
    await env.call(s1, "join_room", {"room_code": code1})  # no-op error, already member
    await env.call(s3, "join_room", {"room_code": code1})
    await env.call(s1, "toggle_ready", {"ready": True})
    await env.call(s3, "toggle_ready", {"ready": True})
    await settle()
    s4 = env.connect(4)
    ack = await env.call(s4, "join_room", {"room_code": code1})
    assert ack["error_code"] == "match_in_progress"
    await env.close()


async def test_join_passes_network_address_and_rate_limits():
    seen = []
    env = Env(address_for=lambda sid: seen.append(sid) or "1.2.3.4")
    s1 = env.connect(1)
    code = (await env.call(s1, "create_room"))["room_code"]
    limit = env.config["join_limit_per_address"]
    codes = []
    for n in range(2, 2 + limit + 1):
        s = env.connect(n)
        codes.append((await env.call(s, "join_room", {"room_code": "ZZZZZZ"}))["error_code"])
    assert seen[0] == "sid2"
    assert codes[:limit] == ["room_not_found"] * limit
    assert codes[limit] == "rate_limited"
    await env.close()


async def test_address_from_environ_when_no_override():
    env = Env()
    s1 = env.connect(1)
    code = (await env.call(s1, "create_room"))["room_code"]
    env.sio.environs["sid2"] = {"REMOTE_ADDR": "9.9.9.9"}
    s2 = env.connect(2)
    limit = env.config["join_limit_per_address"]
    for _ in range(limit):
        await env.call(s2, "join_room", {"room_code": "ZZZZZZ"})
    assert "9.9.9.9" in env.rs._join_by_address
    await env.close()


async def test_acting_player_comes_from_binding_not_payload():
    env = Env()
    s1, s2 = env.connect(1), env.connect(2)
    code = (await env.call(s1, "create_room"))["room_code"]
    ack = await env.call(s2, "join_room", {"room_code": code, "player_id": uid(1), "username": "evil"})
    assert ack["ok"]
    names = {m["player_id"]: m["username"] for m in ack["members"]}
    assert names == {uid(1): "user1", uid(2): "user2"}
    await env.call(s2, "toggle_ready", {"ready": True, "player_id": uid(1)})
    room = env.rs.registry.rooms[code]
    assert room.members[uid(2)].ready and not room.members[uid(1)].ready
    await env.close()


async def test_unbound_sid_is_rejected():
    env = Env()
    ack = await env.call("ghost", "create_room")
    assert ack["ok"] is False and ack["error_code"] == "not_authenticated"
    await env.close()


async def test_leave_room_leaves_sio_room_and_broadcasts():
    env = Env()
    s1, s2 = env.connect(1), env.connect(2)
    code = (await env.call(s1, "create_room"))["room_code"]
    await env.call(s2, "join_room", {"room_code": code})
    assert await env.call(s2, "leave_room") == {"ok": True}
    assert env.sio.rooms[code] == {s1}
    assert len(env.sio.events("room_state")[-1][1]["members"]) == 1
    assert await env.call(s1, "leave_room") == {"ok": True}
    assert env.sio.rooms[code] == set()
    err_ack = await env.call(s1, "leave_room")
    assert err_ack["error_code"] == "not_a_member"
    await env.close()


async def test_toggle_ready_and_errors():
    env = Env()
    s1 = env.connect(1)
    assert (await env.call(s1, "toggle_ready", {"ready": True}))["error_code"] == "not_a_member"
    assert (await env.call(s1, "toggle_ready", {"ready": "yes"}))["error_code"] == "invalid_payload"
    code = (await env.call(s1, "create_room"))["room_code"]
    assert await env.call(s1, "toggle_ready", {"ready": True}) == {"ok": True}
    assert env.rs.registry.rooms[code].members[uid(1)].ready
    assert env.sio.events("room_state")[-1][1]["members"][0]["ready"] is True
    await env.close()


async def test_countdown_cancel_and_started_broadcasts():
    env = Env()
    s1, s2 = env.connect(1), env.connect(2)
    code = (await env.call(s1, "create_room"))["room_code"]
    await env.call(s2, "join_room", {"room_code": code})
    await env.call(s1, "toggle_ready", {"ready": True})
    await env.call(s2, "toggle_ready", {"ready": True})
    await settle()
    cd = env.sio.events("match_countdown")
    assert len(cd) == 1 and cd[0][3] == code and "passage_text" in cd[0][1]
    await env.call(s2, "toggle_ready", {"ready": False})
    cc = env.sio.events("countdown_cancelled")
    assert len(cc) == 1 and cc[0][3] == code
    await env.call(s2, "toggle_ready", {"ready": True})
    await settle()
    assert len(env.sio.events("match_countdown")) == 2
    await env.close()


async def test_match_started_and_rematch_broadcast():
    env = Env()
    clock = {"t": 10.0}
    env.rs._clock = lambda: clock["t"]
    env.rs._ms._clock = lambda: clock["t"]
    s1, s2 = env.connect(1), env.connect(2)
    code = (await env.call(s1, "create_room"))["room_code"]
    await env.call(s2, "join_room", {"room_code": code})
    await env.call(s1, "toggle_ready", {"ready": True})
    await env.call(s2, "toggle_ready", {"ready": True})
    await settle()
    match_id = env.rs.registry.rooms[code].current_match.match_id
    clock["t"] = 20.0
    await env.rs._ms.submit(code, "COUNTDOWN_END", match_id)
    ms_ev = env.sio.events("match_started")
    assert len(ms_ev) == 1 and ms_ev[0][3] == code and ms_ev[0][1]["match_id"] == match_id
    # rematch is a no-op outside FINISHED
    assert await env.call(s1, "request_rematch") == {"ok": True}
    assert env.sio.events("room_returned_to_lobby") == []
    # force FINISHED then rematch
    room = env.rs.registry.rooms[code]
    from app.domain.room import RoomState
    room.state = RoomState.FINISHED
    assert await env.call(s2, "request_rematch") == {"ok": True}
    rl = env.sio.events("room_returned_to_lobby")
    assert len(rl) == 1 and rl[0][3] == code
    await env.close()


async def test_rematch_not_a_member():
    env = Env()
    s1 = env.connect(1)
    assert (await env.call(s1, "request_rematch"))["error_code"] == "not_a_member"
    await env.close()


async def test_notifier_recipients_go_to_sids():
    sio = FakeSio()
    from app.realtime.auth import ChannelRegistry

    reg = ChannelRegistry()
    reg.bind("sidA", "playerA")
    n = make_notifier(sio, reg)
    await n("ROOM01", "x", {"a": 1}, ["playerA", "rawsid"])
    await n("ROOM01", "y", {"b": 2}, None)
    assert sio.emitted == [
        ("x", {"a": 1}, "sidA", None),
        ("x", {"a": 1}, "rawsid", None),
        ("y", {"b": 2}, None, "ROOM01"),
    ]
