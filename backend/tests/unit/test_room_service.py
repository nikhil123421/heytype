"""Unit tests for the room service (task 10.6)."""

from __future__ import annotations

import asyncio
import random
import uuid

import pytest

from app.config import GameConfig
from app.domain.power_engine import Effect
from app.domain.room import (
    AlreadyInRoom,
    MatchInProgress,
    NotAMember,
    RoomFull,
    RoomNotFound,
    RoomState,
)
from app.services.match_service import CHECK_CLOSURE, MatchService
from app.services.room_service import (
    COUNTDOWN_END,
    RESULTS_TIMEOUT,
    RateLimited,
    RoomService,
)

# 20 distinct 250-character passages: 5,000 characters in total (>= min_stream_length 3,700).
PASSAGES = [(f"p{i:02d}", (f"w{i:02d} " * 63)[:249] + "x") for i in range(20)]


def uid(n: int) -> str:
    return str(uuid.UUID(int=n))


class Clock:
    def __init__(self, t: float = 0.0) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


class Recorder:
    def __init__(self) -> None:
        self.events: list[tuple[str, str, dict]] = []

    async def __call__(self, room_code, name, payload, recipients=None):
        self.events.append((room_code, name, payload))

    def names(self):
        return [e[1] for e in self.events]

    def payloads(self, name):
        return [e[2] for e in self.events if e[1] == name]


class FakeSleep:
    def __init__(self) -> None:
        self.waits: list[tuple[float, asyncio.Event]] = []

    async def __call__(self, delay: float) -> None:
        ev = asyncio.Event()
        self.waits.append((delay, ev))
        try:
            await ev.wait()
        finally:
            ev.set()  # a cancelled sleep is no longer pending

    def pending(self, delay: float):
        return [ev for d, ev in self.waits if d == delay and not ev.is_set()]

    def release(self, delay: float) -> None:
        for ev in self.pending(delay):
            ev.set()


async def settle() -> None:
    for _ in range(15):
        await asyncio.sleep(0)


class Env:
    def __init__(self) -> None:
        self.clock = Clock(10.0)
        self.rec = Recorder()
        self.sleep = FakeSleep()
        self.config = GameConfig.defaults()
        self.ms = MatchService(self.config, None, self.rec, self.clock)
        self.rs = RoomService(
            self.ms, self.config, self.rec,
            passages=lambda: PASSAGES, clock=self.clock, sleep=self.sleep,
            to_epoch_ms=lambda t: int(t * 1000), rng=random.Random(1),
        )

    async def lobby(self, n: int = 2):
        view = await self.rs.create_room(uid(1), "u1")
        code = view["room_code"]
        for i in range(2, n + 1):
            await self.rs.join_room(code, uid(i), f"u{i}", f"addr{i}")
        return code, self.rs.registry.rooms[code]

    async def countdown(self, n: int = 2):
        code, room = await self.lobby(n)
        for i in range(1, n + 1):
            await self.rs.toggle_ready(uid(i), True)
        await settle()
        return code, room

    async def racing(self, n: int = 2):
        code, room = await self.countdown(n)
        self.clock.t += 3.0
        self.sleep.release(3.0)
        await settle()
        return code, room

    async def close_match(self, code):
        self.clock.t += 400
        assert await self.ms.check_closure(code)
        await settle()


@pytest.fixture
async def env():
    e = Env()
    yield e
    await e.rs.shutdown()
    for code in list(e.ms._runtimes):
        await e.ms.unregister_room(code)


# ------------------------------------------------------------ create / join


async def test_create_returns_unique_code_and_host(env):
    v1 = await env.rs.create_room(uid(1), "u1")
    v2 = await env.rs.create_room(uid(2), "u2")
    assert v1["room_code"] != v2["room_code"]
    assert len(v1["room_code"]) == 6 and v1["room_state"] == "LOBBY"
    assert [m["host"] for m in v1["members"]] == [True]
    assert env.ms.has_room(v1["room_code"])


async def test_create_twice_rejected_with_current_code(env):
    v = await env.rs.create_room(uid(1), "u1")
    with pytest.raises(AlreadyInRoom) as ei:
        await env.rs.create_room(uid(1), "u1")
    assert ei.value.room_code == v["room_code"]


async def test_join_broadcasts_member_list(env):
    code, _ = await env.lobby(1)
    view = await env.rs.join_room(code.lower(), uid(2), "u2", "a")  # case-insensitive
    assert [m["username"] for m in view["members"]] == ["u1", "u2"]
    last = env.rec.payloads("room_state")[-1]
    assert len(last["members"]) == 2


async def test_join_errors(env):
    code, _ = await env.lobby(1)
    with pytest.raises(RoomNotFound):
        await env.rs.join_room("ZZZZZZ", uid(5), "u5", "a")
    with pytest.raises(RoomNotFound):
        await env.rs.join_room("ab", uid(5), "u5", "a")
    other = await env.rs.create_room(uid(9), "u9")
    with pytest.raises(AlreadyInRoom) as ei:
        await env.rs.join_room(code, uid(9), "u9", "a")
    assert ei.value.room_code == other["room_code"]


async def test_join_full_and_in_progress(env):
    code, _ = await env.lobby(4)
    with pytest.raises(RoomFull):
        await env.rs.join_room(code, uid(5), "u5", "a")
    code2, _ = await env.lobby(1) if False else (None, None)
    # in progress: a separate room that is racing
    e2 = Env()
    code, _ = await e2.countdown(2)
    with pytest.raises(MatchInProgress):
        await e2.rs.join_room(code, uid(7), "u7", "a")
    await e2.rs.shutdown()
    await e2.ms.unregister_room(code)


async def test_join_rate_limit_per_player(env):
    code, _ = await env.lobby(1)
    for _ in range(10):
        with pytest.raises(RoomNotFound):
            await env.rs.join_room("ZZZZZZ", uid(5), "u5", f"x{_}")
    with pytest.raises(RateLimited) as ei:
        await env.rs.join_room("ZZZZZZ", uid(5), "u5", "y")
    assert ei.value.code == "rate_limited"
    env.clock.t += 61
    with pytest.raises(RoomNotFound):
        await env.rs.join_room("ZZZZZZ", uid(5), "u5", "y")


async def test_join_rate_limit_per_address(env):
    for i in range(10):
        with pytest.raises(RoomNotFound):
            await env.rs.join_room("ZZZZZZ", uid(100 + i), "u", "same")
    with pytest.raises(RateLimited):
        await env.rs.join_room("ZZZZZZ", uid(200), "u", "same")
    with pytest.raises(RoomNotFound):
        await env.rs.join_room("ZZZZZZ", uid(200), "u", "other")


# ------------------------------------------------------------ ready / start


async def test_ready_toggle_broadcast(env):
    code, room = await env.lobby(3)
    n = len(env.rec.payloads("room_state"))
    await env.rs.toggle_ready(uid(1), True)
    ps = env.rec.payloads("room_state")
    assert len(ps) == n + 1
    assert [m["ready"] for m in ps[-1]["members"]] == [True, False, False]
    assert room.state is RoomState.LOBBY


async def test_not_member_toggle(env):
    with pytest.raises(NotAMember):
        await env.rs.toggle_ready(uid(42), True)


async def test_all_ready_starts_countdown_new_match_excluding_previous(env):
    code, room = await env.countdown(2)
    m1 = room.current_match
    assert room.state is RoomState.COUNTDOWN and m1.state.value == "COUNTDOWN"
    cd = env.rec.payloads("match_countdown")[-1]
    assert cd["match_id"] == m1.match_id and cd["passage_text"] == m1.passage_text
    assert cd["countdown_deadline"] == 13000 and cd["server_time"] == 10000
    assert env.sleep.pending(3.0)
    # cancel and restart: new id, different passage
    await env.rs.toggle_ready(uid(2), False)
    await env.rs.toggle_ready(uid(2), True)
    await settle()
    m2 = room.current_match
    assert m2.match_id != m1.match_id and m2.passage_id != m1.passage_id


async def test_countdown_end_enters_racing(env):
    code, room = await env.countdown(2)
    match = room.current_match
    for p in match.players.values():
        p.typing = type(p.typing)(last_consumed_sequence=7)
    env.clock.t = 13.0
    env.sleep.release(3.0)
    await settle()
    assert room.state is RoomState.RACING and match.start_time == 13.0
    for p in match.players.values():
        assert p.typing.last_consumed_sequence == 0
        assert p.rate_bucket.tokens == env.config["bucket_capacity"]
    assert env.rec.payloads("match_started")[-1]["match_id"] == match.match_id
    assert env.rec.payloads("match_started")[-1]["start_time"] == 13000


# ------------------------------------------------------------ cancellation


async def test_cancel_on_not_ready(env):
    code, room = await env.countdown(3)
    old = room.current_match
    await env.rs.toggle_ready(uid(2), False)
    assert room.state is RoomState.LOBBY and old.state.value == "CANCELLED"
    assert room.current_match is None
    assert [m.ready for m in room.members.values()] == [True, False, True]
    assert env.rec.payloads("countdown_cancelled")[-1]["reason"]
    assert not env.sleep.pending(3.0)  # timer cancelled


async def test_cancel_on_leave(env):
    code, room = await env.countdown(3)
    old = room.current_match
    await env.rs.leave_room(uid(3))
    assert old.state.value == "CANCELLED"
    assert set(room.members) == {uid(1), uid(2)}
    assert all(m.ready for m in room.members.values())
    assert env.rec.names().count("countdown_cancelled") == 1
    # Req 7.1: the remaining two are still Ready, so a fresh Countdown starts at once
    new = room.current_match
    assert room.state is RoomState.COUNTDOWN
    assert new is not old and new.match_id != old.match_id
    assert new.passage_id != old.passage_id and new.state.value == "COUNTDOWN"
    names = env.rec.names()
    assert names.index("countdown_cancelled") < len(names) - 1 - names[::-1].index("match_countdown")
    assert env.rec.payloads("match_countdown")[-1]["match_id"] == new.match_id


async def test_leave_cancelling_countdown_with_one_member_left_stays_lobby(env):
    code, room = await env.countdown(2)
    await env.rs.leave_room(uid(2))
    assert room.state is RoomState.LOBBY and room.current_match is None


async def test_leave_cancelling_countdown_stays_lobby_if_remaining_not_ready(env):
    code, room = await env.lobby(3)
    for i in (1, 2, 3):
        await env.rs.toggle_ready(uid(i), True)
    await settle()
    await env.rs.toggle_ready(uid(1), False)  # cancels; u1 not ready again
    await env.rs.leave_room(uid(3))
    assert room.state is RoomState.LOBBY


async def test_cancel_on_channel_lost(env):
    code, room = await env.countdown(2)
    assert await env.rs.on_channel_lost_during_countdown(code, uid(2))
    assert room.state is RoomState.LOBBY
    assert [m.ready for m in room.members.values()] == [True, False]
    assert not await env.rs.on_channel_lost_during_countdown(code, uid(2))
    assert not await env.rs.on_channel_lost_during_countdown("NOPE12", uid(2))


async def test_stale_countdown_end_ignored(env):
    code, room = await env.countdown(2)
    old_id = room.current_match.match_id
    await env.rs.toggle_ready(uid(1), False)
    env.clock.t += 5
    assert await env.ms.submit(code, COUNTDOWN_END, old_id) is False
    assert room.state is RoomState.LOBBY
    # a new countdown is not affected by the old id either
    await env.rs.toggle_ready(uid(1), True)
    await settle()
    assert await env.ms.submit(code, COUNTDOWN_END, old_id) is False
    assert room.state is RoomState.COUNTDOWN


# ------------------------------------------------------------------- leave


async def test_leave_lobby_host_succession(env):
    code, room = await env.lobby(3)
    await env.rs.leave_room(uid(1))
    assert room.host_id == uid(2)
    last = env.rec.payloads("room_state")[-1]
    assert [m["host"] for m in last["members"]] == [True, False]
    assert env.rs.registry.room_code_of(uid(1)) is None


async def test_last_leave_deletes_room_and_stops_worker(env):
    code, room = await env.lobby(2)
    await env.rs.leave_room(uid(2))
    res = await env.rs.leave_room(uid(1))
    assert res["room_deleted"]
    await env.rs.drain()
    assert code not in env.rs.registry.rooms
    assert not env.ms.has_room(code)


async def test_leave_not_member(env):
    with pytest.raises(NotAMember):
        await env.rs.leave_room(uid(77))


async def test_leave_during_racing_marks_dnf_match_continues(env):
    code, room = await env.racing(3)
    await env.rs.leave_room(uid(3))
    match = room.current_match
    assert match.players[uid(3)].status == "DNF"
    assert room.state is RoomState.RACING
    assert env.rs.is_player_in_active_match(uid(1))
    assert not env.rs.is_player_in_active_match(uid(3))


# --------------------------------------------------- results / rematch


async def test_match_close_schedules_return_after_30s(env):
    code, room = await env.racing(2)
    await env.close_match(code)
    assert room.state is RoomState.FINISHED
    assert env.sleep.pending(30)
    env.sleep.release(30)
    await settle()
    assert room.state is RoomState.LOBBY and room.current_match is None
    assert env.rec.names().count("room_returned_to_lobby") == 1


async def test_rematch_returns_early_clears_effects_and_ready(env):
    code, room = await env.racing(2)
    await env.close_match(code)
    match = room.current_match
    match.players[uid(1)].active_effects.append(Effect("FLIP_CURSE", uid(2), uid(1), 0.0, 99.0))
    res = await env.rs.request_rematch(uid(2))
    assert res["returned"] is True
    assert room.state is RoomState.LOBBY
    assert all(not m.ready for m in room.members.values())
    assert not match.players[uid(1)].active_effects
    assert not env.sleep.pending(30)  # timeout cancelled


async def test_second_rematch_and_stale_timeout_are_noops(env):
    code, room = await env.racing(2)
    await env.close_match(code)
    old_id = room.current_match.match_id
    await env.rs.request_rematch(uid(1))
    again = await env.rs.request_rematch(uid(2))
    assert again["returned"] is False
    assert await env.ms.submit(code, RESULTS_TIMEOUT, old_id) is False
    assert env.rec.names().count("room_returned_to_lobby") == 1


# ---------------------------------------------------------- active match


async def test_is_player_in_active_match(env):
    code, room = await env.lobby(2)
    assert not env.rs.is_player_in_active_match(uid(1))
    assert not env.rs.is_player_in_active_match(uid(99))
    for i in (1, 2):
        await env.rs.toggle_ready(uid(i), True)
    await settle()
    assert env.rs.is_player_in_active_match(uid(1))  # COUNTDOWN
    env.clock.t += 3
    env.sleep.release(3.0)
    await settle()
    assert env.rs.is_player_in_active_match(uid(2))  # RACING
    await env.close_match(code)
    assert not env.rs.is_player_in_active_match(uid(1))  # FINISHED
