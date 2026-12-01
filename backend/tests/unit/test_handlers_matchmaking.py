"""Matchmaking handlers and lifecycle hooks (task 19.4, Requirement 42)."""

from __future__ import annotations

from typing import Any

import pytest

from app.realtime.handlers_matchmaking import (
    MatchmakingHandlerDeps,
    make_room_membership_hooks,
    register_matchmaking_handlers,
)
from app.realtime.handlers_room import RoomHandlerDeps, register_room_handlers
from app.schemas.socketio_schemas import MatchFoundPayload, MatchSearchStatusPayload
from app.services.matchmaking_service import MatchmakingService
from tests.unit.test_connection_lifecycle import Env, settle, uid


class MMEnv(Env):
    def __init__(self) -> None:
        super().__init__()
        on_paired, on_dissolved = make_room_membership_hooks(self.realtime)
        self.mm = MatchmakingService(
            self.rs, self.config, self.rs._notify, clock=self.ft,
            to_epoch_ms=lambda t: int(t * 1000),
            on_paired=on_paired, on_dissolved=on_dissolved,
        )
        self.lc.deps.matchmaking = self.mm
        register_matchmaking_handlers(
            self.realtime, MatchmakingHandlerDeps(self.mm, username_for=self.lc.username_for)
        )
        register_room_handlers(
            self.realtime, RoomHandlerDeps(self.rs, username_for=self.lc.username_for)
        )

    async def call(self, n: int, event: str, data: Any = None) -> Any:
        return await self.sio.handlers[event](self.sids[n], data)

    def statuses(self, n: int) -> list[dict]:
        return self.sio.to_sid("match_search_status", self.sids[n])


@pytest.fixture
async def env():
    e = MMEnv()
    yield e
    await e.close()


async def test_find_match_ack_and_searching_status(env: MMEnv) -> None:
    await env.connect(1)
    ack = await env.call(1, "find_match", {})
    assert ack["ok"] is True and ack["status"] == "SEARCHING"
    assert isinstance(ack["searching_since_ms"], int) and isinstance(ack["server_time_ms"], int)
    searching = [s for s in env.statuses(1) if s["status"] == "SEARCHING"]
    assert len(searching) == 1
    MatchSearchStatusPayload.model_validate(searching[0])
    assert env.mm.is_searching(uid(1))


async def test_find_match_without_payload_and_repeat_is_idempotent(env: MMEnv) -> None:
    await env.connect(1)
    first = await env.call(1, "find_match", None)
    second = await env.call(1, "find_match", {})
    assert second["ok"] and second["searching_since_ms"] == first["searching_since_ms"]
    assert env.mm.queue_size() == 1


async def test_find_match_inside_room_is_already_in_room(env: MMEnv) -> None:
    code, _ = await env.lobby(2)
    ack = await env.call(1, "find_match", {})
    assert ack["ok"] is False and ack["error_code"] == "already_in_room"
    assert ack["room_code"] == code
    assert env.mm.queue_size() == 0


async def test_create_and_join_room_rejected_while_searching(env: MMEnv) -> None:
    await env.connect(1)
    await env.connect(2)
    other = await env.rs.create_room(uid(2), "name2", env.sids[2])
    await env.call(1, "find_match", {})
    created = await env.call(1, "create_room", {})
    joined = await env.call(1, "join_room", {"room_code": other["room_code"]})
    assert created["ok"] is False and created["error_code"] == "already_searching"
    assert joined["ok"] is False and joined["error_code"] == "already_searching"
    assert env.mm.is_searching(uid(1))


async def test_cancel_is_idempotent(env: MMEnv) -> None:
    await env.connect(1)
    await env.call(1, "find_match", {})
    first = await env.call(1, "cancel_match_search", {})
    second = await env.call(1, "cancel_match_search", {})
    assert first == {"ok": True, "status": "IDLE"} and second == first
    idle = [s for s in env.statuses(1) if s["reason"] == "cancelled"]
    assert len(idle) == 1 and idle[0]["status"] == "IDLE"
    assert not env.mm.is_searching(uid(1))


async def test_rate_limited_after_ten_events(env: MMEnv) -> None:
    await env.connect(1)
    for _ in range(10):
        assert (await env.call(1, "find_match", {}))["ok"] is True
    ack = await env.call(1, "find_match", {})
    assert ack["ok"] is False and ack["error_code"] == "rate_limited"
    ack = await env.call(1, "cancel_match_search", {})
    assert ack["ok"] is False and ack["error_code"] == "rate_limited"


async def test_pairing_enters_both_sids_and_sends_match_found(env: MMEnv) -> None:
    await env.connect(1)
    await env.connect(2)
    await env.call(1, "find_match", {})
    await env.call(2, "find_match", {})
    code = env.rs.registry.room_code_of(uid(1))
    assert code and env.rs.registry.room_code_of(uid(2)) == code
    assert env.sio.rooms[code] == {env.sids[1], env.sids[2]}
    f1 = env.sio.to_sid("match_found", env.sids[1])
    f2 = env.sio.to_sid("match_found", env.sids[2])
    assert len(f1) == 1 and len(f2) == 1
    assert MatchFoundPayload.model_validate(f1[0]).opponent_username == "name2"
    assert MatchFoundPayload.model_validate(f2[0]).opponent_username == "name1"
    assert f1[0]["room_code"] == code
    assert not env.mm.is_searching(uid(1)) and not env.mm.is_searching(uid(2))


async def test_join_room_by_matchmade_code_is_room_not_found(env: MMEnv) -> None:
    await env.connect(1)
    await env.connect(2)
    await env.connect(3)
    await env.call(1, "find_match", {})
    await env.call(2, "find_match", {})
    code = env.rs.registry.room_code_of(uid(1))
    ack = await env.call(3, "join_room", {"room_code": code})
    assert ack["ok"] is False and ack["error_code"] == "room_not_found"


async def test_countdown_starts_after_delay_and_reaches_socket_room(env: MMEnv) -> None:
    await env.connect(1)
    await env.connect(2)
    await env.call(1, "find_match", {})
    await env.call(2, "find_match", {})
    code = env.rs.registry.room_code_of(uid(1))
    await settle()  # let the delay timer register its sleep
    await env.ft.advance(env.config["match_found_delay_seconds"] + 0.5)
    assert env.sio.to_room("match_countdown", code)  # no Ready action needed


async def test_disconnect_while_searching_removes_entry(env: MMEnv) -> None:
    await env.connect(1)
    await env.call(1, "find_match", {})
    await env.disconnect(1)
    await settle()
    assert env.mm.queue_size() == 0 and not env.mm.is_searching(uid(1))


async def test_disconnect_during_match_found_delay_requeues_other(env: MMEnv) -> None:
    await env.connect(1)
    await env.connect(2)
    await env.call(1, "find_match", {})
    await env.call(2, "find_match", {})
    code = env.rs.registry.room_code_of(uid(1))
    await env.disconnect(1)
    await settle()
    assert code not in env.rs.registry.rooms
    assert env.rs.registry.room_code_of(uid(2)) is None
    assert env.mm.is_searching(uid(2)) and not env.mm.is_searching(uid(1))
    assert env.sids[2] not in env.sio.rooms.get(code, set())
    opp_left = [s for s in env.statuses(2) if s["reason"] == "opponent_left"]
    assert len(opp_left) == 1 and opp_left[0]["status"] == "SEARCHING"
    await env.ft.advance(5.0)  # the stale MATCH_FOUND_END timer must do nothing
    assert env.rs.registry.room_code_of(uid(2)) is None


async def test_idle_not_searching_emitted_on_connect(env: MMEnv) -> None:
    await env.connect(1)
    idle = env.statuses(1)
    assert len(idle) == 1
    assert idle[0]["status"] == "IDLE" and idle[0]["reason"] == "not_searching"
    assert idle[0]["searching_since_ms"] is None
    MatchSearchStatusPayload.model_validate(idle[0])


async def test_acting_player_comes_from_binding_not_payload(env: MMEnv) -> None:
    await env.connect(1)
    await env.connect(2)
    ack = await env.call(1, "find_match", {"player_id": uid(2), "username": "evil"})
    assert ack["ok"] is True
    assert env.mm.is_searching(uid(1)) and not env.mm.is_searching(uid(2))
