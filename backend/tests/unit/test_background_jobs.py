"""Unit tests for background jobs (task 10.9) and the effect_expired follow-up."""

from __future__ import annotations

import asyncio
import random
import uuid

import pytest

from app.config import GameConfig
from app.domain.power_engine import Effect
from app.domain.room import RoomState
from app.services.background_jobs import GRACE_EXPIRED, BackgroundJobs
from app.services.economy_service import ReprocessReport
from app.services.match_service import KeystrokeRequest, MatchService
from app.services.room_service import RoomService

# 20 distinct 250-character passages: 5,000 characters in total (>= min_stream_length 3,700).
PASSAGES = [(f"p{i:02d}", (f"w{i:02d} " * 63)[:249] + "x") for i in range(20)]


def uid(n: int) -> str:
    return str(uuid.UUID(int=n))


async def settle() -> None:
    for _ in range(40):
        await asyncio.sleep(0)


class FakeTime:
    """Fake monotonic clock and sleep; ``advance`` steps time and wakes sleepers."""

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


class Recorder:
    def __init__(self) -> None:
        self.events: list[tuple[str, str, dict]] = []

    async def __call__(self, room_code, name, payload, recipients=None):
        self.events.append((room_code, name, payload))

    def names(self):
        return [e[1] for e in self.events]

    def payloads(self, name):
        return [e[2] for e in self.events if e[1] == name]


class FakeEconomy:
    def __init__(self) -> None:
        self.retries = 0
        self.passes = 0

    async def retry_unpersisted(self):
        self.retries += 1
        return []

    async def reprocess_unpaid(self, limit: int = 100):
        self.passes += 1
        return ReprocessReport(True, [], [])


class Env:
    def __init__(self, economy=None, on_drop=None) -> None:
        self.ft = FakeTime()
        self.rec = Recorder()
        self.config = GameConfig.defaults()
        ms_ms = lambda t: int(t * 1000)  # noqa: E731
        self.ms = MatchService(self.config, None, self.rec, self.ft, to_epoch_ms=ms_ms)
        self.rs = RoomService(
            self.ms, self.config, self.rec, passages=lambda: PASSAGES, clock=self.ft,
            sleep=self.ft.sleep, to_epoch_ms=ms_ms, rng=random.Random(1),
        )
        self.jobs = BackgroundJobs(
            self.ms, self.rs, self.config, economy,
            on_drop=on_drop, clock=self.ft, sleep=self.ft.sleep, to_epoch_ms=ms_ms,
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
        await self.ft.advance(3.0)
        assert room.state is RoomState.RACING
        return code, room

    async def type_text(self, code, pid, match, count=None):
        text = match.passage_text if count is None else match.passage_text[:count]
        for i, ch in enumerate(text):
            await self.ms.submit_keystroke(
                code, KeystrokeRequest(pid, match.match_id, f"e{pid[-3:]}-{i}", i + 1, ch)
            )


@pytest.fixture
async def env():
    e = Env()
    e.jobs.start()
    yield e
    await e.jobs.stop()
    await e.rs.shutdown()
    for code in list(e.ms._runtimes):
        await e.ms.unregister_room(code)


# ----------------------------------------------------------------- closure


# Closure at the Match_Deadline (Requirement 43); see test_timed_matches.py.


# -------------------------------------------------------------- grace timers


async def test_disconnect_in_lobby_removed_after_grace(env):
    code, room = await env.lobby(2)
    assert await env.jobs.on_disconnect(code, uid(2)) is True
    assert env.rec.payloads("player_disconnected") == [{"player_id": uid(2)}]
    assert env.jobs.is_in_grace(code, uid(2))
    await env.ft.advance(29)
    assert uid(2) in room.members
    await env.ft.advance(1)
    assert uid(2) not in room.members
    assert env.rs.registry.room_code_of(uid(2)) is None
    assert not env.jobs.is_in_grace(code, uid(2))


async def test_disconnect_in_racing_marks_dnf_keeps_progress(env):
    code, room = await env.racing(3)
    match = room.current_match
    await env.type_text(code, uid(3), match, count=4)
    await env.jobs.on_disconnect(code, uid(3))
    await env.ft.advance(19)  # Req 43.11: 20 s grace while RACING
    assert match.players[uid(3)].status == "ACTIVE"  # still an Active_Player in grace
    await env.ft.advance(1)
    p = match.players[uid(3)]
    assert p.status == "DNF" and len(p.typing.typed_buffer) == 4
    assert room.state is RoomState.RACING
    assert uid(3) not in room.members


async def test_reconnect_within_grace_cancels_timer(env):
    code, room = await env.lobby(2)
    await env.jobs.on_disconnect(code, uid(2))
    await env.ft.advance(10)
    assert await env.jobs.on_reconnect(code, uid(2), sid="s2") is True
    assert env.rec.payloads("player_reconnected") == [{"player_id": uid(2)}]
    assert not env.jobs.is_in_grace(code, uid(2))
    assert room.members[uid(2)].sid == "s2"
    await env.ft.advance(60)
    assert uid(2) in room.members
    assert await env.jobs.on_reconnect(code, uid(2)) is False  # nothing to cancel


async def test_reconnect_after_grace_returns_false(env):
    code, room = await env.lobby(2)
    await env.jobs.on_disconnect(code, uid(2))
    await env.ft.advance(30)
    assert await env.jobs.on_reconnect(code, uid(2), sid="s") is False


async def test_grace_expiry_after_closure_is_noop(env):
    code, room = await env.racing(3)
    match = room.current_match
    await env.type_text(code, uid(1), match, count=5)  # the Winner at the deadline
    await env.ft.advance(match.start_time + 110 - env.ft.t)
    await env.jobs.on_disconnect(code, uid(3))  # 20 s grace would end 10 s after closure
    await env.ft.advance(10)  # Match_Deadline at Start_Time + 120: closure, grace had 10 s left
    assert room.state is RoomState.FINISHED
    assert match.players[uid(3)].status == "DNF"  # by closure (Req 23.9)
    assert not env.jobs.is_in_grace(code, uid(3))  # grace timer cancelled
    assert uid(3) in room.members
    # a stale expiry event does nothing
    assert await env.ms.submit(code, GRACE_EXPIRED, (uid(3), 1.0)) is False
    await env.ft.advance(10)  # the original grace deadline passes
    assert uid(3) in room.members


async def test_disconnect_during_countdown_cancels_and_starts_grace(env):
    code, room = await env.countdown(2)
    assert room.state is RoomState.COUNTDOWN
    assert await env.jobs.on_disconnect(code, uid(2)) is True
    assert room.state is RoomState.LOBBY and room.current_match is None
    assert env.rec.payloads("countdown_cancelled")[-1]["reason"] == "channel_lost"
    assert env.jobs.is_in_grace(code, uid(2))
    assert room.members[uid(2)].ready is False
    await env.ft.advance(30)
    assert uid(2) not in room.members


async def test_disconnect_unknown_room_or_member(env):
    assert await env.jobs.on_disconnect("NOPE12", uid(1)) is False
    code, _ = await env.lobby(1)
    assert await env.jobs.on_disconnect(code, uid(9)) is False
    assert await env.jobs.on_disconnect(code, uid(1)) is True
    assert await env.jobs.on_disconnect(code, uid(1)) is False  # grace already running


# --------------------------------------------------------------- heartbeat


async def test_heartbeat_reports_silent_channel_after_10s():
    dropped: list = []
    e = Env(on_drop=dropped.append)
    e.jobs.start()
    try:
        e.jobs.record_activity("sid-a")
        await e.ft.advance(4)
        e.jobs.record_activity("sid-b")
        await e.ft.advance(5)  # 9 s since sid-a
        assert dropped == []
        await e.ft.advance(1)  # 10 s
        assert dropped == ["sid-a"]
        await e.ft.advance(4)  # sid-b silent 10 s
        assert dropped == ["sid-a", "sid-b"]
        await e.ft.advance(20)
        assert dropped == ["sid-a", "sid-b"]  # reported once
    finally:
        await e.jobs.stop()


async def test_heartbeat_activity_resets_timer():
    dropped: list = []
    e = Env(on_drop=dropped.append)
    e.jobs.start()
    try:
        e.jobs.record_activity("s")
        await e.ft.advance(8)
        e.jobs.record_activity("s")
        await e.ft.advance(8)
        assert dropped == []
    finally:
        await e.jobs.stop()


# -------------------------------------------------------------- idle rooms


async def test_idle_room_deleted_after_10_minutes_only_without_connected(env):
    code, room = await env.lobby(2)
    other = await env.rs.create_room(uid(7), "u7")
    ocode = other["room_code"]
    env.rs.registry.rooms[ocode].members[uid(7)].sid = "live"
    await env.ft.advance(500)
    assert code in env.rs.registry.rooms
    await env.ft.advance(200)  # > 10 min after the sweep first saw it idle
    await env.rs.drain()
    assert code not in env.rs.registry.rooms
    assert not env.ms.has_room(code)
    assert env.rs.registry.room_code_of(uid(1)) is None  # code and members released
    assert ocode in env.rs.registry.rooms and env.ms.has_room(ocode)


async def test_reconnected_member_resets_idle_clock(env):
    code, room = await env.lobby(1)
    await env.ft.advance(400)
    room.members[uid(1)].sid = "x"
    await env.ft.advance(120)  # sweep sees a connected member
    room.members[uid(1)].sid = None
    await env.ft.advance(540)
    assert code in env.rs.registry.rooms
    await env.ft.advance(180)
    await env.rs.drain()
    assert code not in env.rs.registry.rooms


# ------------------------------------------------------------ effect expiry


async def test_effect_sweep_broadcasts_and_removes_only_expired(env):
    code, room = await env.racing(2)
    match = room.current_match
    now = env.ft.t
    short = Effect("FLIP_CURSE", uid(1), uid(2), now, now + 5)
    long = Effect("FOG_OF_FEAR", uid(1), uid(2), now, now + 100)
    match.players[uid(2)].active_effects.extend([short, long])
    await env.ft.advance(4)
    assert env.rec.payloads("effect_expired") == []
    await env.ft.advance(2)
    exp = env.rec.payloads("effect_expired")
    assert len(exp) == 1 and exp[0]["power"] == "FLIP_CURSE"
    assert exp[0]["target_id"] == uid(2) and exp[0]["expiry_time"] == int((now + 5) * 1000)
    assert match.players[uid(2)].active_effects == [long]
    assert exp[0]["reason"] == "expired"  # Req 45.33
    await env.ft.advance(10)
    assert len(env.rec.payloads("effect_expired")) == 1


async def test_effect_sweep_emits_ward_ended_to_the_warded_player_on_natural_expiry(env):
    from app.domain.power_engine import Ward

    code, room = await env.racing(2)
    match = room.current_match
    now = env.ft.t
    match.players[uid(2)].ward = Ward(uid(2), now, now + 5)
    await env.ft.advance(4)
    assert env.rec.payloads("ward_ended") == []
    await env.ft.advance(2)
    assert env.rec.payloads("ward_ended") == [
        {"power": "IRON_WILL", "caster_id": uid(2), "reason": "expired"}]
    assert match.players[uid(2)].ward is None
    await env.ft.advance(10)
    assert len(env.rec.payloads("ward_ended")) == 1


# ------------------------------------------------- early-ended effects (FU 2)


async def test_effect_expired_when_target_leaves_racing(env):
    code, room = await env.racing(3)
    match = room.current_match
    now = env.ft.t
    match.players[uid(2)].active_effects.append(Effect("FOG_OF_FEAR", uid(1), uid(2), now, now + 50))
    await env.rs.leave_room(uid(2))
    assert [x["target_id"] for x in env.rec.payloads("effect_expired")] == [uid(2)]


async def test_effect_expired_when_target_dnf_by_grace(env):
    code, room = await env.racing(3)
    match = room.current_match
    now = env.ft.t
    match.players[uid(3)].active_effects.append(Effect("PHANTOM_FINGERS", uid(1), uid(3), now, now + 100))
    await env.jobs.on_disconnect(code, uid(3))
    await env.ft.advance(30)
    assert len(env.rec.payloads("effect_expired")) == 1


async def test_effect_expired_for_every_effect_at_match_close(env):
    code, room = await env.racing(2)
    match = room.current_match
    now = env.ft.t
    match.players[uid(1)].active_effects.append(Effect("FLIP_CURSE", uid(2), uid(1), now, now + 1000))
    match.players[uid(2)].active_effects.append(Effect("FOG_OF_FEAR", uid(1), uid(2), now, now + 1000))
    await env.ft.advance(match.start_time + 120 - env.ft.t)
    assert room.state is RoomState.FINISHED
    assert sorted(x["power"] for x in env.rec.payloads("effect_expired")) == ["FLIP_CURSE", "FOG_OF_FEAR"]
    # nothing is reported twice by the sweep afterwards
    await env.ft.advance(5)
    assert len(env.rec.payloads("effect_expired")) == 2


# -------------------------------------------------------- unpaid reprocessing


async def test_unpaid_reprocessing_at_start_and_every_60s():
    econ = FakeEconomy()
    e = Env(economy=econ)
    e.jobs.start()
    try:
        await settle()
        assert (econ.retries, econ.passes) == (1, 1)
        await e.ft.advance(59)
        assert econ.passes == 1
        await e.ft.advance(1)
        assert (econ.retries, econ.passes) == (2, 2)
        await e.ft.advance(60)
        assert econ.passes == 3
    finally:
        await e.jobs.stop()


async def test_reprocessing_failure_does_not_stop_loop(caplog):
    class Boom(FakeEconomy):
        async def reprocess_unpaid(self, limit: int = 100):
            self.passes += 1
            raise RuntimeError("db down")

    econ = Boom()
    e = Env(economy=econ)
    e.jobs.start()
    try:
        await settle()
        await e.ft.advance(60)
        assert econ.passes == 2
    finally:
        await e.jobs.stop()


# ----------------------------------------------------------------- lifecycle


async def test_start_stop_cancels_all_tasks():
    econ = FakeEconomy()
    e = Env(economy=econ)
    e.jobs.start()
    e.jobs.start()  # idempotent
    tasks = list(e.jobs._tasks)
    assert len(tasks) == 5
    code, _ = await e.lobby(2)
    await e.jobs.on_disconnect(code, uid(2))
    grace = list(e.jobs._grace.values())
    assert grace
    await e.jobs.stop()
    assert all(t.done() for t in tasks + grace)
    assert e.jobs._tasks == [] and e.jobs._grace == {}
    await e.rs.shutdown()
    await e.ms.unregister_room(code)
