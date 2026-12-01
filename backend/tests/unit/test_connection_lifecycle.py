"""Connection lifecycle (task 11.6): disconnect, reconnect, removal, room_lost."""

from __future__ import annotations

import asyncio
import json
import random
import uuid
from types import SimpleNamespace
from typing import Any

import pytest

from app.api.rate_limits import AddressRateLimiter
from app.config import GameConfig, Settings
from app.domain.power_engine import DOUBLE_TAP_CURSE, PHANTOM_FINGERS, Effect
from app.domain.room import RoomState
from app.realtime.connection_lifecycle import ConnectionLifecycle, LifecycleDeps
from app.realtime.handlers_room import make_notifier
from app.realtime.server import RealtimeServer
from app.repositories.players_repo import PlayerProfile
from app.services.background_jobs import BackgroundJobs
from app.services.match_service import KeystrokeRequest, MatchService
from app.services.room_service import RoomService

# 20 distinct 250-character passages: 5,000 characters in total (>= min_stream_length 3,700).
PASSAGES = [(f"p{i:02d}", (f"w{i:02d} " * 63)[:249] + "x") for i in range(20)]
INVENTORY = {"FLIP_CURSE": 2}


def uid(n: int) -> str:
    return str(uuid.UUID(int=n))


async def settle() -> None:
    for _ in range(40):
        await asyncio.sleep(0)


class FakeTime:
    def __init__(self, t: float = 100.0) -> None:
        self.t = t
        self.waiters: list[tuple[float, "asyncio.Future[None]"]] = []

    def __call__(self) -> float:
        return self.t

    async def sleep(self, delay: float) -> None:
        fut: "asyncio.Future[None]" = asyncio.get_running_loop().create_future()
        self.waiters.append((self.t + delay, fut))
        await fut

    async def advance(self, dt: float, step: float = 1.0) -> None:
        target = self.t + dt
        while self.t < target - 1e-9:
            self.t = min(self.t + step, target)
            due = [w for w in self.waiters if w[0] <= self.t + 1e-9 and not w[1].done()]
            self.waiters = [w for w in self.waiters if w not in due and not w[1].done()]
            for _, f in sorted(due, key=lambda w: w[0]):
                f.set_result(None)
            await settle()


class FakeSio:
    def __init__(self) -> None:
        self.handlers: dict[str, Any] = {}
        self.emitted: list[tuple[str, Any, dict]] = []
        self.rooms: dict[str, set[str]] = {}
        self.disconnected: list[str] = []

    def on(self, event: str, handler: Any) -> None:
        self.handlers[event] = handler

    async def emit(self, event: str, data: Any, **kw: Any) -> None:
        self.emitted.append((event, data, kw))

    async def enter_room(self, sid: str, room: str) -> None:
        self.rooms.setdefault(room, set()).add(sid)

    async def leave_room(self, sid: str, room: str) -> None:
        self.rooms.get(room, set()).discard(sid)

    async def disconnect(self, sid: str) -> None:
        self.disconnected.append(sid)
        await self.handlers["disconnect"](sid)

    def to_sid(self, event: str, sid: str) -> list[Any]:
        return [d for e, d, kw in self.emitted if e == event and kw.get("to") == sid]

    def to_room(self, event: str, code: str) -> list[Any]:
        return [d for e, d, kw in self.emitted if e == event and kw.get("room") == code]


class FakeAuth:
    async def authenticate(self, token: str) -> PlayerProfile:
        n = int(token[1:])
        return PlayerProfile(uid(n), f"name{n}", 77, dict(INVENTORY))


class Env:
    def __init__(self) -> None:
        self.ft = FakeTime()
        self.sio = FakeSio()
        self.config = GameConfig.defaults()
        state = SimpleNamespace(
            auth_service=FakeAuth(),
            address_limiter=AddressRateLimiter(),
            game_config=self.config,
            settings=Settings(DATABASE_URL="x", TOKEN_HASH_KEY="y"),
        )
        self.realtime = RealtimeServer(self.sio, state, clock=self.ft)  # type: ignore[arg-type]
        notifier = make_notifier(self.sio, lambda: self.realtime.channels)
        ms_ms = lambda t: int(t * 1000)  # noqa: E731
        self.ms = MatchService(self.config, None, notifier, self.ft, to_epoch_ms=ms_ms)
        self.rs = RoomService(
            self.ms, self.config, notifier, passages=lambda: PASSAGES, clock=self.ft,
            sleep=self.ft.sleep, to_epoch_ms=ms_ms, rng=random.Random(1),
        )
        self.lc = ConnectionLifecycle(self.realtime, LifecycleDeps(self.rs, self.ms, to_epoch_ms=ms_ms))
        self.jobs = BackgroundJobs(
            self.ms, self.rs, self.config, None, on_drop=self.lc.on_drop,
            clock=self.ft, sleep=self.ft.sleep, to_epoch_ms=ms_ms,
        )
        self.lc.jobs = self.jobs
        self.lc.install()
        self.jobs.start()
        self.sids: dict[int, str] = {}

    async def connect(self, n: int, sid: str | None = None, **auth_extra: Any) -> str:
        sid = sid or f"s{n}"
        await self.sio.handlers["connect"](
            sid, {"REMOTE_ADDR": "1.1.1.1"}, {"player_token": f"t{n}", **auth_extra}
        )
        self.sids[n] = sid
        return sid

    async def disconnect(self, n: int) -> None:
        await self.sio.handlers["disconnect"](self.sids[n])

    async def lobby(self, n: int = 2):
        view = await self.rs.create_room(uid(1), "name1", await self.connect(1))
        await self.sio.enter_room(self.sids[1], view["room_code"])
        code = view["room_code"]
        for i in range(2, n + 1):
            sid = await self.connect(i)
            await self.rs.join_room(code, uid(i), f"name{i}", f"a{i}", sid)
            await self.sio.enter_room(sid, code)
        return code, self.rs.registry.rooms[code]

    async def countdown(self, n: int = 2):
        code, room = await self.lobby(n)
        for i in range(1, n + 1):
            await self.rs.toggle_ready(uid(i), True)
        await settle()
        return code, room

    async def racing(self, n: int = 2):
        code, room = await self.countdown(n)
        await self.ft.advance(3.0)
        assert room.state is RoomState.RACING
        return code, room

    async def key(self, code, pid, match, seq, ch):
        return await self.ms.submit_keystroke(
            code, KeystrokeRequest(pid, match.match_id, f"e{pid[-2:]}-{seq}", seq, ch)
        )

    async def advance_alive(self, dt: float) -> None:
        """Advance time while connected channels keep sending activity (heartbeat)."""
        end = self.ft.t + dt
        while self.ft.t < end - 1e-9:
            for sid in self.sids.values():
                if self.realtime.channels.player_for(sid):
                    self.jobs.record_activity(sid)
            await self.ft.advance(min(2.0, end - self.ft.t))

    async def close(self):
        await self.jobs.stop()
        await self.rs.shutdown()
        for code in list(self.ms._runtimes):
            await self.ms.unregister_room(code)


@pytest.fixture
async def env():
    e = Env()
    yield e
    await e.close()


# ------------------------------------------------------------- disconnect


async def test_disconnect_in_lobby_starts_grace_notifies_and_removes(env):
    code, room = await env.lobby(2)
    await env.disconnect(2)
    await settle()
    m = room.members[uid(2)]
    assert m.sid is None and m.disconnect_grace_deadline == env.ft.t + 30
    assert env.jobs.is_in_grace(code, uid(2))
    assert env.sio.to_room("player_disconnected", code) == [{"player_id": uid(2)}]
    assert "s2" not in env.sio.rooms[code]
    await env.ft.advance(31)
    assert uid(2) not in room.members  # Req 23.4


async def test_stale_sid_disconnect_is_ignored(env):
    code, room = await env.lobby(1)
    await env.connect(1, "s1b")  # displaces s1; fake sio fires disconnect(s1)
    await env.sio.handlers["disconnect"]("s1")
    await settle()
    assert room.members[uid(1)].sid == "s1b"
    assert not env.jobs.is_in_grace(code, uid(1))
    assert env.sio.to_room("player_disconnected", code) == []


async def test_disconnect_during_countdown_cancels_to_lobby(env):
    code, room = await env.countdown(2)
    assert room.state is RoomState.COUNTDOWN
    await env.disconnect(2)
    await settle()
    assert room.state is RoomState.LOBBY and room.current_match is None
    assert room.members[uid(2)].ready is False and room.members[uid(1)].ready is True
    assert env.sio.to_room("countdown_cancelled", code)
    assert env.jobs.is_in_grace(code, uid(2))


async def test_disconnect_during_racing_keeps_state_then_dnf(env):
    code, room = await env.racing(2)
    match = room.current_match
    for i, ch in enumerate(match.passage_text[:3]):
        await env.key(code, uid(2), match, i + 1, ch)
    before = match.players[uid(2)].typing
    await env.disconnect(2)
    await settle()
    assert match.players[uid(2)].typing == before and match.players[uid(2)].status == "ACTIVE"
    assert env.sio.to_room("player_disconnected", code)
    await env.ft.advance(31)
    assert match.players[uid(2)].status == "DNF"
    assert match.players[uid(2)].typing.typed_buffer == before.typed_buffer  # progress kept


async def test_heartbeat_drop_disconnects_the_sid(env):
    code, room = await env.lobby(2)
    await env.lc.on_drop("s2")
    await settle()
    assert env.sio.disconnected == ["s2"]
    assert env.jobs.is_in_grace(code, uid(2))


async def test_silent_channel_dropped_by_heartbeat_sweep(env):
    code, room = await env.lobby(2)
    await env.ft.advance(env.config["heartbeat_drop_seconds"] + 2)
    assert set(env.sio.disconnected) >= {"s1", "s2"}


# -------------------------------------------------------------- reconnect


async def test_reconnect_during_racing_restores_full_state(env):
    code, room = await env.racing(2)
    match = room.current_match
    p2 = match.players[uid(2)]
    now = env.ft.t
    for power in (DOUBLE_TAP_CURSE, PHANTOM_FINGERS):
        p2.active_effects.append(Effect(power, uid(1), uid(2), now, now + 20))
    await env.key(code, uid(2), match, 1, "x")  # arms
    await env.key(code, uid(2), match, 2, "x")  # appends a Phantom_Placeholder
    await env.key(code, uid(2), match, 3, "y")  # arms 'y'
    # player 1 types something private
    await env.key(code, uid(1), match, 1, match.passage_text[0])
    bucket = p2.rate_bucket
    await env.disconnect(2)
    await settle()
    await env.ft.advance(4)
    sid = await env.connect(2, "s2-new")
    await settle()

    assert not env.jobs.is_in_grace(code, uid(2))  # Req 24.1
    assert room.members[uid(2)].sid == sid and room.members[uid(2)].disconnect_grace_deadline is None
    assert env.sio.rooms[code] >= {sid} and "s2" not in env.sio.rooms[code]
    assert env.sio.to_room("player_reconnected", code) == [{"player_id": uid(2)}]
    (snap,) = env.sio.to_sid("reconnected_state", sid)
    m = snap["match"]
    assert snap["room_state"] == "RACING" and m["match_id"] == match.match_id
    assert m["passage_text"] == match.passage_text and m["start_time"] is not None
    you = m["you"]
    assert you["typed_buffer"] == [{"c": None, "phantom": True}] or any(
        e.get("phantom") for e in you["typed_buffer"]
    )
    assert you["last_consumed_sequence"] == 3 and you["armed_character"] == "y"
    assert {e["power"] for e in m["effects"]} == {DOUBLE_TAP_CURSE, PHANTOM_FINGERS}
    assert all(e["remaining_seconds"] == pytest.approx(16.0) for e in m["effects"])
    assert len(m["players"]) == 2 and all("typed_buffer" not in p for p in m["players"])
    assert snap["results"] is None
    assert snap["matchmade"] is False
    # no other player's buffer anywhere in the payload (only the recipient's own)
    assert json.dumps(snap).count("typed_buffer") == 1
    assert p2.rate_bucket == bucket  # Req 24.6, 37.1


async def test_reconnect_after_countdown_cancel_shows_lobby_not_ready(env):
    code, room = await env.countdown(2)
    await env.disconnect(2)
    await settle()
    sid = await env.connect(2, "s2-new")
    await settle()
    (snap,) = env.sio.to_sid("reconnected_state", sid)
    assert snap["room_state"] == "LOBBY" and snap["match"] is None and snap["current_match_id"] is None
    me = next(m for m in snap["members"] if m["player_id"] == uid(2))
    assert me["ready"] is False and me["connected"] is True  # Req 24.3


async def test_reconnect_after_finished_sends_results(env):
    code, room = await env.racing(2)
    match = room.current_match
    await env.advance_alive(match.start_time + 110 - env.ft.t)
    await env.disconnect(2)
    await settle()
    await env.advance_alive(11)  # Match_Deadline (Start_Time + 120) closes the match inside the 20 s grace
    assert room.state is RoomState.FINISHED
    sid = await env.connect(2, "s2-new")
    await settle()
    (snap,) = env.sio.to_sid("reconnected_state", sid)
    assert snap["room_state"] == "FINISHED"
    assert snap["results"]["match_id"] == match.match_id  # Req 24.4
    assert {p["player_id"] for p in snap["results"]["players"]} == {uid(1), uid(2)}


# ---------------------------------------------------- removal / room lost


async def test_connect_after_grace_removal_emits_removed_with_balances(env):
    code, room = await env.lobby(2)
    await env.disconnect(2)
    await env.ft.advance(31)
    assert uid(2) not in room.members
    sid = await env.connect(2, "s2-new", room_code=code)
    (msg,) = env.sio.to_sid("removed_from_room", sid)
    assert msg["room_code"] == code and msg["coin_balance"] == 77 and msg["inventory"] == INVENTORY
    assert env.sio.to_sid("room_lost", sid) == []


async def test_unknown_reported_room_emits_room_lost_with_balance_and_inventory(env):
    sid = await env.connect(5, room_code="zzzzzz", match_id=str(uuid.uuid4()))
    (msg,) = env.sio.to_sid("room_lost", sid)
    assert msg["coin_balance"] == 77 and msg["inventory"] == INVENTORY
    assert env.sio.to_sid("removed_from_room", sid) == []


async def test_plain_connect_emits_nothing(env):
    sid = await env.connect(5)
    assert env.sio.to_sid("room_lost", sid) == [] and env.sio.to_sid("reconnected_state", sid) == []


# ------------------------------------------------- grace re-armed at lobby


async def test_member_disconnected_across_match_is_removed_after_return_to_lobby(env):
    code, room = await env.racing(2)
    match = room.current_match
    await env.advance_alive(match.start_time + 110 - env.ft.t)
    await env.disconnect(2)
    await settle()
    await env.advance_alive(11)
    assert room.state is RoomState.FINISHED
    assert not env.jobs.is_in_grace(code, uid(2))  # cancelled at closure (23.9)
    await env.rs.request_rematch(uid(1))
    assert room.state is RoomState.LOBBY
    assert env.jobs.is_in_grace(code, uid(2))  # fresh grace (23.4)
    assert room.members[uid(2)].disconnect_grace_deadline == env.ft.t + 30
    await env.ft.advance(31)
    assert uid(2) not in room.members
    sid3 = await env.connect(3)
    await env.rs.join_room(code, uid(3), "name3", "a3", sid3)
    for p in (1, 3):
        await env.rs.toggle_ready(uid(p), True)
    await settle()
    assert room.state is RoomState.COUNTDOWN


# ------------------------------------------------------------ username_for


async def test_username_for_cached_at_connect_and_dropped_on_disconnect(env):
    await env.connect(4)
    assert env.lc.username_for(uid(4)) == "name4"
    await env.disconnect(4)
    with pytest.raises(LookupError):
        env.lc.username_for(uid(4))
