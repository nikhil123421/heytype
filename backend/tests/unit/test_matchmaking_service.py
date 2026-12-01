"""Unit tests for the matchmaking service and match-found flow (task 19.3)."""

from __future__ import annotations

import pytest

from app.domain.room import (
    AlreadyInRoom,
    AlreadySearching,
    RoomNotFound,
    RoomState,
)
from app.services.matchmaking_service import MatchmakingService
from app.services.room_service import MATCH_FOUND_END, RateLimited
from tests.unit.test_room_service import Env, settle, uid


class MEnv(Env):
    def __init__(self) -> None:
        super().__init__()
        self.mm = MatchmakingService(
            self.rs, self.config, self.rec, clock=self.clock, to_epoch_ms=lambda t: int(t * 1000)
        )

    def statuses(self, pid):
        return [
            e[2] for e in self.rec.events
            if e[1] == "match_search_status"
        ]


@pytest.fixture
async def env():
    e = MEnv()
    yield e
    await e.rs.shutdown()
    for code in list(e.ms._runtimes):
        await e.ms.unregister_room(code)


async def find(env, n):
    return await env.mm.find_match(uid(n), f"u{n}")


async def test_enqueue_idempotent(env):
    a = await find(env, 1)
    env.clock.t += 5
    b = await find(env, 1)
    assert a["status"] == "SEARCHING" and a["searching_since_ms"] == 10000
    assert b["searching_since_ms"] == 10000
    assert env.mm.queue_size() == 1 and env.mm.is_searching(uid(1))
    assert len(env.rec.payloads("match_search_status")) == 1


async def test_already_in_room(env):
    view = await env.rs.create_room(uid(1), "u1")
    with pytest.raises(AlreadyInRoom) as ei:
        await find(env, 1)
    assert ei.value.room_code == view["room_code"]
    assert env.mm.queue_size() == 0


async def test_already_searching_on_create_and_join(env):
    code = (await env.rs.create_room(uid(2), "u2"))["room_code"]
    await find(env, 1)
    with pytest.raises(AlreadySearching):
        await env.rs.create_room(uid(1), "u1")
    with pytest.raises(AlreadySearching):
        await env.rs.join_room(code, uid(1), "u1", "addr")
    assert env.mm.is_searching(uid(1))


async def test_fifo_pairs_first_two_and_match_found(env):
    for n in (1, 2, 3):
        env.clock.t += 1
        await find(env, n)
    assert env.mm.queue_size() == 1 and env.mm.is_searching(uid(3))
    code = env.rs.registry.room_code_of(uid(1))
    assert code == env.rs.registry.room_code_of(uid(2))
    room = env.rs.registry.rooms[code]
    assert room.matchmade and room.host_id == uid(1) and room.match_found_pending
    found = [e for e in env.rec.events if e[1] == "match_found"]
    assert len(found) == 2
    assert found[0][2]["opponent_username"] == "u2" and found[1][2]["opponent_username"] == "u1"
    assert found[0][2]["room_code"] == code
    assert found[0][2]["match_found_delay_seconds"] == 2


async def test_auto_countdown_after_delay(env):
    await find(env, 1)
    await find(env, 2)
    code = env.rs.registry.room_code_of(uid(1))
    room = env.rs.registry.rooms[code]
    await settle()
    assert room.state is RoomState.LOBBY
    env.clock.t += 2
    env.sleep.release(2)
    await settle()
    assert room.state is RoomState.COUNTDOWN and not room.match_found_pending
    assert all(m.ready for m in room.members.values())
    assert "match_countdown" in env.rec.names()
    assert room.current_match is not None


async def test_opponent_leaves_during_delay_requeues_remaining(env):
    await find(env, 1)
    env.clock.t += 1
    await find(env, 2)
    env.clock.t += 1
    await find(env, 3)  # waits behind the pair
    code = env.rs.registry.room_code_of(uid(1))
    await env.rs.leave_room(uid(2))
    await settle()
    assert code not in env.rs.registry.rooms
    # u1 re-queued ahead of u3 -> immediately paired with u3 (original position kept)
    assert env.rs.registry.room_code_of(uid(2)) is None
    new_code = env.rs.registry.room_code_of(uid(1))
    assert new_code and new_code != code
    assert env.rs.registry.room_code_of(uid(3)) == new_code
    assert env.rs.registry.rooms[new_code].host_id == uid(1)
    statuses = env.rec.payloads("match_search_status")
    assert any(s["reason"] == "opponent_left" and s["status"] == "SEARCHING" for s in statuses)
    assert not env.mm.is_searching(uid(2))


async def test_requeue_waits_when_alone(env):
    await find(env, 1)
    await find(env, 2)
    code = env.rs.registry.room_code_of(uid(1))
    await env.rs.leave_room(uid(1))
    await settle()
    assert code not in env.rs.registry.rooms
    assert env.mm.is_searching(uid(2)) and env.mm.queue_size() == 1
    assert env.rs.registry.room_code_of(uid(2)) is None
    # a stale match-found timer does nothing
    env.sleep.release(2)
    await settle()


async def test_channel_lost_during_delay_requeues(env):
    await find(env, 1)
    await find(env, 2)
    code = env.rs.registry.room_code_of(uid(1))
    await env.rs.on_channel_lost_during_countdown(code, uid(1))
    await settle()
    assert code not in env.rs.registry.rooms
    assert env.mm.is_searching(uid(2)) and not env.mm.is_searching(uid(1))


async def test_cancel_idempotent(env):
    await find(env, 1)
    r = await env.mm.cancel_match_search(uid(1))
    assert r == {"ok": True, "status": "IDLE"}
    r2 = await env.mm.cancel_match_search(uid(1))
    assert r2["status"] == "IDLE"
    idle = [s for s in env.rec.payloads("match_search_status") if s["status"] == "IDLE"]
    assert len(idle) == 1 and idle[0]["reason"] == "cancelled"
    assert env.mm.queue_size() == 0


async def test_disconnect_removes_entry(env):
    await find(env, 1)
    assert await env.mm.remove_on_disconnect(uid(1)) is True
    assert await env.mm.remove_on_disconnect(uid(1)) is False
    assert env.mm.queue_size() == 0
    await find(env, 2)
    assert env.rs.registry.room_code_of(uid(2)) is None  # no ghost pairing


async def test_rate_limit_counts_find_and_cancel_together(env):
    for i in range(5):
        await find(env, 1)
        await env.mm.cancel_match_search(uid(1))
    with pytest.raises(RateLimited):
        await find(env, 1)
    with pytest.raises(RateLimited):
        await env.mm.cancel_match_search(uid(1))
    env.clock.t += 61
    await find(env, 1)
    assert env.mm.is_searching(uid(1))


async def test_matchmade_room_rejects_join_by_code(env):
    await find(env, 1)
    await find(env, 2)
    code = env.rs.registry.room_code_of(uid(1))
    with pytest.raises(RoomNotFound):
        await env.rs.join_room(code, uid(5), "u5", "addr5")
    await settle()
    env.clock.t += 2
    env.sleep.release(2)
    await settle()
    with pytest.raises(RoomNotFound):
        await env.rs.join_room(code, uid(5), "u5", "addr5")
    assert len(env.rs.registry.rooms[code].members) == 2


async def test_purchases_allowed_while_searching(env):
    await find(env, 1)
    assert env.rs.is_player_in_active_match(uid(1)) is False


async def test_rematch_returns_to_lobby_with_ready_rules(env):
    await find(env, 1)
    await find(env, 2)
    code = env.rs.registry.room_code_of(uid(1))
    room = env.rs.registry.rooms[code]
    await settle()
    env.clock.t += 2
    env.sleep.release(2)
    await settle()
    env.clock.t += 3
    env.sleep.release(3)
    await settle()
    assert room.state is RoomState.RACING
    await env.close_match(code)
    assert room.state is RoomState.FINISHED
    await env.rs.request_rematch(uid(1))
    await settle()
    assert room.state is RoomState.LOBBY
    assert not any(m.ready for m in room.members.values())
    await env.rs.toggle_ready(uid(1), True)
    await settle()
    assert room.state is RoomState.LOBBY
    await env.rs.toggle_ready(uid(2), True)
    await settle()
    assert room.state is RoomState.COUNTDOWN
    # "Find new match" = leave then find_match
    await env.rs.leave_room(uid(1))
    await settle()
    assert env.rs.registry.room_code_of(uid(1)) is None
    await find(env, 1)
    assert env.mm.is_searching(uid(1))
