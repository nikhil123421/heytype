"""Deadline timer and deadline rule gaps for timed Matches (task 22.10, Req 43.5-43.7, 43.14, 43.19).

Complements test_match_service.py, test_background_jobs.py and test_handlers_match.py.
"""

from __future__ import annotations

import asyncio
import uuid

from app.config import GameConfig
from app.services.match_service import MATCH_DEADLINE, MatchService

from tests.unit import test_handlers_match as hm
from tests.unit import test_match_service as tms
from tests.unit import test_power_service as tps

CODE = "ABCDEF"
P1, P2, MATCH_ID = tms.P1, tms.P2, tms.MATCH_ID
START, DEADLINE = 3.0, 123.0  # Start_Time and Start_Time + match_duration_seconds


class ManualSleep:
    """Sleep whose waiters are released by the test."""

    def __init__(self) -> None:
        self.calls: list[tuple[float, "asyncio.Future[None]"]] = []

    async def __call__(self, delay: float) -> None:
        fut: "asyncio.Future[None]" = asyncio.get_running_loop().create_future()
        self.calls.append((delay, fut))
        await fut

    def release(self, i: int = -1) -> None:
        self.calls[i][1].set_result(None)


async def timed_service(economy=None):
    clock = tms.Clock(START)
    rec = tms.Recorder()
    sleep = ManualSleep()
    svc = MatchService(GameConfig.defaults(), economy, rec, clock, sleep=sleep)
    room = tms.make_room()
    svc.register_room(room)
    await svc.begin_racing(CODE)
    for _ in range(5):
        await asyncio.sleep(0)
    return svc, room, rec, clock, sleep


async def test_timer_is_armed_for_the_full_duration_and_closes_the_match():
    svc, room, rec, clock, sleep = await timed_service()
    assert [d for d, _ in sleep.calls] == [120.0]
    clock.t = DEADLINE
    sleep.release()
    for _ in range(10):
        await asyncio.sleep(0)
    assert room.current_match.state.value == "FINISHED"
    assert rec.names().count("match_results") == 1
    assert CODE not in svc._deadline_timers
    await svc.unregister_room(CODE)


async def test_timer_waking_early_rearms_for_the_remainder():
    svc, room, rec, clock, sleep = await timed_service()
    clock.t = 100.0
    sleep.release()  # woke 23 s early
    for _ in range(10):
        await asyncio.sleep(0)
    assert room.current_match.state.value == "RACING"
    assert "match_results" not in rec.names()
    assert [d for d, _ in sleep.calls] == [120.0, 23.0]
    clock.t = DEADLINE
    sleep.release()
    for _ in range(10):
        await asyncio.sleep(0)
    assert room.current_match.state.value == "FINISHED"
    assert rec.names().count("match_results") == 1
    await svc.unregister_room(CODE)


async def test_early_deadline_event_does_not_close_and_late_one_does_not_double_close():
    svc, room, rec, clock, sleep = await timed_service()
    clock.t = 50.0
    assert await svc.submit(CODE, MATCH_DEADLINE) is False  # not due: ignored, timer re-armed
    assert room.current_match.state.value == "RACING"
    assert len(svc._deadline_timers) == 1
    clock.t = DEADLINE
    assert await svc.submit(CODE, MATCH_DEADLINE) is True
    assert CODE not in svc._deadline_timers  # cancelled by closure
    clock.t = DEADLINE + 5
    assert await svc.submit(CODE, MATCH_DEADLINE) is False  # late event for a closed match
    assert rec.names().count("match_results") == 1 and rec.names().count("winner_declared") <= 1
    await svc.unregister_room(CODE)


async def test_deadline_event_without_a_racing_match_is_ignored():
    clock = tms.Clock(0.0)
    rec = tms.Recorder()
    svc = MatchService(GameConfig.defaults(), None, rec, clock, sleep=ManualSleep())
    svc.register_room(tms.make_room())  # COUNTDOWN
    clock.t = 500.0
    assert await svc.submit(CODE, MATCH_DEADLINE) is False
    assert rec.events == [] and svc._deadline_timers == {}
    await svc.unregister_room(CODE)


async def test_unregistering_the_room_cancels_the_deadline_timer():
    svc, room, rec, clock, sleep = await timed_service()
    timer = svc._deadline_timers[CODE]
    await svc.unregister_room(CODE)
    await asyncio.sleep(0)
    assert timer.cancelled() and CODE not in svc._deadline_timers
    assert rec.names().count("match_results") == 0


async def test_keystroke_one_tick_before_deadline_applies_and_at_deadline_is_closed():
    econ = tms.FakeEconomy()
    svc, room, rec, clock, _ = await timed_service(econ)
    clock.t = DEADLINE - 0.001
    ack = await svc.submit_keystroke(CODE, tms.ks(P1, 1, "a"))
    assert ack["outcome"] == "APPLIED"
    clock.t = DEADLINE
    rej = await svc.submit_keystroke(CODE, tms.ks(P1, 2, "b"))  # no timer event needed
    assert rej["reason"] == "MATCH_CLOSED"
    assert room.current_match.state.value == "FINISHED"
    (res,) = rec.payloads("match_results")
    assert res["players"][0]["player_id"] == P1 and res["players"][0]["correct_chars"] == 1
    await svc.drain()
    assert len(econ.results) == 1
    await svc.unregister_room(CODE)


async def test_activation_at_the_deadline_is_match_closed_and_closes_the_match():
    ps, ms, room, log, notifier, inv, clock = await tps.setup()
    clock.t = DEADLINE  # Start_Time 3 + 120
    out = await ps.activate(CODE, P1, tps.req("r-late001"))
    assert out == {"ok": False, "reason": "MATCH_CLOSED"}
    assert room.current_match.state.value == "FINISHED"
    assert tps.deducts(log) == [] and not room.current_match.players[P2].active_effects
    await ms.unregister_room(CODE)


async def test_resync_reply_carries_stream_times_duration_and_full_buffer():
    s = await hm.setup("abcdef")
    await s.sio.handlers["keystroke"]("s1", hm.ks(1, "a"))
    await s.sio.handlers["keystroke"]("s1", hm.ks(2, "x"))
    res = await s.sio.handlers["resync"]("s1", {"match_id": hm.MATCH_ID})
    assert res["ok"] is True
    assert res["passage_text"] == "abcdef"
    assert res["deadline_time"] - res["start_time"] == 120_000  # epoch-ms, wall-clock based
    assert res["match_duration_seconds"] == 120
    assert res["typed_buffer"] == [{"c": "a"}, {"c": "x"}]  # full buffer, not a tail
    assert res["correct_prefix_len"] == 1
    await s.handlers.close()
    await s.svc.unregister_room(hm.CODE)
