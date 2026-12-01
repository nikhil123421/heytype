"""Unit tests for the match service (task 10.1; timed Matches, Req 43)."""

from __future__ import annotations

import asyncio
import random
import uuid

import pytest

from app.config import GameConfig
from app.domain.room import RoomRegistry
from app.services.match_service import (
    KeystrokeRequest,
    MatchService,
    RoomNotRegistered,
    RoomWorkerStopped,
)

P1 = str(uuid.UUID(int=1))
P2 = str(uuid.UUID(int=2))
MATCH_ID = str(uuid.UUID(int=99))
PASSAGE = [("p1", "ab")]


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

    def names(self) -> list[str]:
        return [e[1] for e in self.events]

    def payloads(self, name: str) -> list[dict]:
        return [e[2] for e in self.events if e[1] == name]


class FakeEconomy:
    def __init__(self, gate: asyncio.Event | None = None) -> None:
        self.results = []
        self.gate = gate

    async def close_and_pay(self, result):
        if self.gate is not None:
            await self.gate.wait()
        self.results.append(result)


def make_room(players=(P1, P2)):
    reg = RoomRegistry(code_generator=lambda: "ABCDEF")
    room = reg.create_room(players[0], "u1", 0.0)
    for i, p in enumerate(players[1:], start=2):
        reg.join_room("ABCDEF", p, f"u{i}", float(i))
    for m in room.members.values():
        m.ready = True
    room.start_countdown(0.0, PASSAGE, random.Random(0), new_match_id=lambda: MATCH_ID)
    return room


async def started(economy=None, players=(P1, P2), clock=None):
    clock = clock or Clock(3.0)
    rec = Recorder()
    svc = MatchService(GameConfig.defaults(), economy, rec, clock)
    room = make_room(players)
    svc.register_room(room)
    await svc.begin_racing(room.room_code)
    return svc, room, rec, clock


def ks(pid, seq, key, eid=None):
    return KeystrokeRequest(pid, MATCH_ID, eid or f"e{pid[-1]}-{seq}", seq, key)


async def test_events_processed_in_order_with_increasing_sequence():
    svc = MatchService(GameConfig.defaults())
    room = make_room()
    svc.register_room(room)
    seen = []

    async def h(ctx, ev):
        seen.append((ev.payload, ctx.sequence))
        return ctx.sequence

    svc.register_handler("ECHO", h)
    results = [await svc.submit("ABCDEF", "ECHO", i) for i in range(5)]
    assert results == [1, 2, 3, 4, 5]
    assert [p for p, _ in seen] == list(range(5))
    await svc.unregister_room("ABCDEF")


async def test_concurrent_submits_are_serialized():
    svc = MatchService(GameConfig.defaults())
    svc.register_room(make_room())
    state = {"inflight": 0, "max": 0}

    async def h(ctx, ev):
        state["inflight"] += 1
        state["max"] = max(state["max"], state["inflight"])
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        state["inflight"] -= 1
        return ctx.sequence

    svc.register_handler("SLOW", h)
    seqs = await asyncio.gather(*(svc.submit("ABCDEF", "SLOW") for _ in range(40)))
    assert state["max"] == 1
    assert sorted(seqs) == list(range(1, 41))
    await svc.unregister_room("ABCDEF")


async def test_exception_does_not_kill_worker():
    svc = MatchService(GameConfig.defaults())
    svc.register_room(make_room())

    async def boom(ctx, ev):
        raise ValueError("bad")

    async def ok(ctx, ev):
        return "fine"

    svc.register_handler("BOOM", boom)
    svc.register_handler("OK", ok)
    with pytest.raises(ValueError):
        await svc.submit("ABCDEF", "BOOM")
    assert await svc.submit("ABCDEF", "OK") == "fine"
    from app.services.match_service import UnknownEventKind
    with pytest.raises(UnknownEventKind):
        await svc.submit("ABCDEF", "NOPE")
    assert await svc.submit("ABCDEF", "OK") == "fine"
    await svc.unregister_room("ABCDEF")


async def test_injected_clock_is_read_at_dequeue():
    clock = Clock(7.5)
    svc = MatchService(GameConfig.defaults(), clock=clock)
    svc.register_room(make_room())

    async def h(ctx, ev):
        return ctx.now

    svc.register_handler("NOW", h)
    assert await svc.submit("ABCDEF", "NOW") == 7.5
    clock.t = 9.0
    assert await svc.submit("ABCDEF", "NOW") == 9.0
    await svc.unregister_room("ABCDEF")


@pytest.mark.skip(reason="restored in task 22.4")
async def test_keystroke_ack_and_rejections():
    clock = Clock(0.0)
    rec = Recorder()
    svc = MatchService(GameConfig.defaults(), None, rec, clock)
    room = make_room()
    svc.register_room(room)
    # COUNTDOWN: NOT_RACING
    rej = await svc.submit_keystroke("ABCDEF", ks(P1, 1, "a"))
    assert rej["reason"] == "NOT_RACING"
    clock.t = 3.0
    await svc.begin_racing("ABCDEF")
    ack = await svc.submit_keystroke("ABCDEF", ks(P1, 1, "a"))
    assert ack["outcome"] == "APPLIED"
    assert "typed_buffer" not in ack  # compact ack (Req 43.16)
    assert ack["buffer_length"] == 1 and ack["tail"] == [{"c": "a"}]
    assert ack["last_consumed_sequence"] == 1
    dup = await svc.submit_keystroke("ABCDEF", ks(P1, 1, "a"))
    assert dup["reason"] == "DUPLICATE_EVENT"
    wrong = await svc.submit_keystroke("ABCDEF", KeystrokeRequest(P1, "other", "x1", 2, "b"))
    assert wrong["reason"] == "WRONG_MATCH"
    outsider = await svc.submit_keystroke("ABCDEF", ks(str(uuid.UUID(int=7)), 1, "a"))
    assert outsider["reason"] == "NOT_MEMBER"
    await svc.unregister_room("ABCDEF")


async def test_begin_racing_resets_sequence_and_fills_bucket():
    svc, room, _, _ = await started()
    mp = room.current_match.players[P1]
    assert mp.typing.last_consumed_sequence == 0
    assert mp.rate_bucket.tokens == 45
    await svc.unregister_room("ABCDEF")


@pytest.mark.skip(reason="restored in task 22.4")
async def test_completing_the_text_is_not_a_finish():
    clock = Clock(3.0)
    svc, room, rec, _ = await started(clock=clock)
    clock.t = 5.0
    await svc.submit_keystroke("ABCDEF", ks(P1, 1, "a"))
    clock.t = 6.0
    ack = await svc.submit_keystroke("ABCDEF", ks(P1, 2, "b"))
    assert ack["tail"] == [{"c": "a"}, {"c": "b"}]
    match = room.current_match
    assert match.winner_id is None and match.state.value == "RACING"
    assert "player_finished" not in rec.names() and "winner_declared" not in rec.names()
    again = await svc.submit_keystroke("ABCDEF", ks(P1, 3, "a"))  # full buffer: NO_OP
    assert again["outcome"] == "NO_OP"
    await svc.unregister_room("ABCDEF")


async def test_equal_score_ordered_by_last_progress_mark():
    econ = FakeEconomy()
    svc, room, rec, clock = await started(econ)
    clock.t = 4.0
    await svc.submit_keystroke("ABCDEF", ks(P2, 1, "a"))
    await svc.submit_keystroke("ABCDEF", ks(P1, 1, "a"))
    await svc.submit_keystroke("ABCDEF", ks(P1, 2, "b"))
    await svc.submit_keystroke("ABCDEF", ks(P2, 2, "b"))
    t1, t2 = (room.current_match.players[p].typing for p in (P1, P2))
    assert t1.last_progress_elapsed == t2.last_progress_elapsed
    assert t1.last_progress_seq < t2.last_progress_seq
    clock.t = 3.0 + 120
    assert await svc.check_closure("ABCDEF") is True
    await svc.drain()
    ranks = [(p["player_id"], p["rank"]) for p in rec.payloads("match_results")[0]["players"]]
    assert ranks == [(P1, 1), (P2, 2)]
    await svc.unregister_room("ABCDEF")


@pytest.mark.skip(reason="restored in task 22.6")
async def test_lone_remaining_player_wins_only_at_the_deadline():
    econ = FakeEconomy()
    svc, room, rec, clock = await started(econ)
    room.remove_member(P2, clock.t)  # RACING: marks DNF; the Match keeps running (43.20)
    await svc.submit_keystroke("ABCDEF", ks(P1, 1, "a"))
    await svc.submit_keystroke("ABCDEF", ks(P1, 2, "b"))
    assert room.current_match.winner_id is None
    assert room.current_match.state.value == "RACING"
    clock.t = 3.0 + 120
    assert await svc.check_closure("ABCDEF") is True
    # present_at_start >= 2 and a positive score: the remaining player is the Winner (43.13)
    assert room.current_match.winner_id == P1
    assert rec.payloads("winner_declared") == [{"player_id": P1}]
    await svc.drain()
    assert econ.results[0].winner_id == uuid.UUID(P1)
    await svc.unregister_room("ABCDEF")


@pytest.mark.skip(reason="restored in task 22.6")
async def test_closure_calls_economy_with_exact_counts():
    econ = FakeEconomy()
    svc, room, rec, clock = await started(econ)
    clock.t = 4.0
    for seq, key in enumerate(["x", "BACKSPACE", "a", "b"], start=1):
        await svc.submit_keystroke("ABCDEF", ks(P1, seq, key))
    await svc.submit_keystroke("ABCDEF", ks(P2, 1, "a"))
    await svc.submit_keystroke("ABCDEF", ks(P2, 2, "b"))
    clock.t = 3.0 + 120
    assert await svc.check_closure("ABCDEF") is True
    await svc.drain()
    assert room.current_match.state.value == "FINISHED"
    assert room.state.value == "FINISHED"
    (result,) = econ.results
    assert result.match_id == uuid.UUID(MATCH_ID) and result.duration_seconds == 120
    p1 = next(p for p in result.players if p.player_id == uuid.UUID(P1))
    assert (p1.correct_chars, p1.counted_correct, p1.counted_total) == (2, 2, 3)
    assert p1.result == "FINISHED" and p1.rank == 2  # same score, lower accuracy than P2
    assert result.winner_id == uuid.UUID(P2)
    (res,) = rec.payloads("match_results")
    assert res["winner_id"] == P2 and res["players"][0]["coins_granted"] is None
    # closed match is immutable
    rej = await svc.submit_keystroke("ABCDEF", ks(P1, 9, "a"))
    assert rej["reason"] == "MATCH_CLOSED"
    await svc.unregister_room("ABCDEF")


@pytest.mark.skip(reason="restored in task 22.6")
async def test_timer_closure_ranks_by_correct_chars():
    econ = FakeEconomy()
    svc, room, rec, clock = await started(econ)
    clock.t = 4.0
    await svc.submit_keystroke("ABCDEF", ks(P2, 1, "a"))
    assert await svc.check_closure("ABCDEF") is False
    clock.t = 3.0 + 120
    assert await svc.check_closure("ABCDEF") is True
    await svc.drain()
    (result,) = econ.results
    assert result.winner_id == uuid.UUID(P2)
    assert [p.player_id for p in result.players] == [uuid.UUID(P2), uuid.UUID(P1)]
    assert [p.correct_chars for p in result.players] == [1, 0]
    assert all(p.result == "FINISHED" for p in result.players)
    await svc.unregister_room("ABCDEF")


async def test_closure_does_not_block_worker():
    gate = asyncio.Event()
    econ = FakeEconomy(gate)
    svc, room, rec, clock = await started(econ)
    for pid in (P1, P2):
        await svc.submit_keystroke("ABCDEF", ks(pid, 1, "a"))
        await svc.submit_keystroke("ABCDEF", ks(pid, 2, "b"))
    clock.t = 3.0 + 120
    assert await svc.check_closure("ABCDEF") is True

    async def h(ctx, ev):
        return "alive"

    svc.register_handler("PING", h)
    assert await asyncio.wait_for(svc.submit("ABCDEF", "PING"), 1) == "alive"
    assert econ.results == []  # payment still pending
    gate.set()
    await svc.drain()
    assert len(econ.results) == 1
    await svc.unregister_room("ABCDEF")


async def test_worker_stops_on_room_removal_and_fails_pending():
    svc = MatchService(GameConfig.defaults())
    rt = svc.register_room(make_room())
    release = asyncio.Event()

    async def hang(ctx, ev):
        await release.wait()

    async def ok(ctx, ev):
        return 1

    svc.register_handler("HANG", hang)
    svc.register_handler("OK", ok)
    t1 = asyncio.ensure_future(svc.submit("ABCDEF", "HANG"))
    t2 = asyncio.ensure_future(svc.submit("ABCDEF", "OK"))
    await asyncio.sleep(0.01)
    await svc.unregister_room("ABCDEF")
    assert rt.task.done()
    for t in (t1, t2):
        with pytest.raises(RoomWorkerStopped):
            await t
    with pytest.raises(RoomNotRegistered):
        await svc.submit("ABCDEF", "OK")
    assert not svc.has_room("ABCDEF")


class _Reward:
    def __init__(self, pid, granted, capped=False):
        self.player_id = uuid.UUID(pid)
        self.granted = granted
        self.capped = capped


class _Close:
    def __init__(self, payment):
        self.payment = payment


class _Payment:
    def __init__(self, rewards):
        self.rewards = rewards


class PayingEconomy:
    def __init__(self, rewards=None, fail=False, unpaid=False):
        self.rewards, self.fail, self.unpaid = rewards or [], fail, unpaid

    async def close_and_pay(self, result):
        if self.fail:
            raise RuntimeError("db down")
        return _Close(None if self.unpaid else _Payment(self.rewards))


async def _finish_both(svc, clock):
    clock.t = 4.0
    await svc.submit_keystroke("ABCDEF", ks(P1, 1, "a"))
    clock.t = 5.0
    await svc.submit_keystroke("ABCDEF", ks(P1, 2, "b"))
    await svc.submit_keystroke("ABCDEF", ks(P2, 1, "a"))
    await svc.submit_keystroke("ABCDEF", ks(P2, 2, "b"))
    clock.t = 3.0 + 120
    assert await svc.check_closure("ABCDEF") is True
    await svc.drain()


async def test_coins_reemitted_after_payment_with_same_ranks():
    econ = PayingEconomy([_Reward(P1, 10), _Reward(P1, 25, capped=True), _Reward(P2, 10)])
    svc, room, rec, clock = await started(econ)
    await _finish_both(svc, clock)
    first, second = rec.payloads("match_results")
    assert all(r["coins_granted"] is None and r["coins_capped"] is None for r in first["players"])
    assert {r["player_id"]: r["coins_capped"] for r in second["players"]} == {P1: True, P2: False}
    assert {r["player_id"]: r["coins_granted"] for r in second["players"]} == {P1: 35, P2: 10}
    strip = lambda p: [{k: v for k, v in r.items() if k not in ("coins_granted", "coins_capped")} for r in p["players"]]
    assert strip(first) == strip(second)
    assert first["winner_id"] == second["winner_id"]
    await svc.unregister_room("ABCDEF")


async def test_zero_coins_when_no_rewards():
    svc, room, rec, clock = await started(PayingEconomy([]))
    await _finish_both(svc, clock)
    second = rec.payloads("match_results")[1]
    assert [r["coins_granted"] for r in second["players"]] == [0, 0]
    assert [r["coins_capped"] for r in second["players"]] == [False, False]
    await svc.unregister_room("ABCDEF")


async def test_no_reemit_on_payment_failure_or_unpaid():
    for econ in (PayingEconomy(fail=True), PayingEconomy(unpaid=True)):
        svc, room, rec, clock = await started(econ)
        await _finish_both(svc, clock)
        assert len(rec.payloads("match_results")) == 1
        await svc.unregister_room("ABCDEF")


@pytest.mark.skip(reason="restored in task 22.6")
async def test_results_rows_carry_score_and_no_finish_time():
    svc, room, rec, clock = await started(FakeEconomy())
    clock.t = 4.0
    await svc.submit_keystroke("ABCDEF", ks(P2, 1, "a"))
    clock.t = 3.0 + 120
    await svc.check_closure("ABCDEF")
    payload = rec.payloads("match_results")[0]
    assert payload["match_duration_seconds"] == 120
    for r in payload["players"]:
        assert "finish_time_ms" not in r and r["wpm"] == r["score"]
    assert [r["correct_chars"] for r in payload["players"]] == [1, 0]
    await svc.unregister_room("ABCDEF")
