"""Match handlers: keystroke and resync over the real RealtimeServer (11.3)."""

from __future__ import annotations

import random
import uuid
from types import SimpleNamespace
from typing import Any

from app.api.rate_limits import AddressRateLimiter
from app.config import Settings, GameConfig
from app.domain.room import RoomRegistry
from app.realtime.handlers_match import MatchHandlerDeps, register_match_handlers
from app.realtime.server import RealtimeServer
from app.repositories.players_repo import PlayerProfile
from app.services.auth_service import InvalidToken
from app.services.match_service import MatchService

P1 = str(uuid.UUID(int=1))
P2 = str(uuid.UUID(int=2))
P3 = str(uuid.UUID(int=3))
MATCH_ID = str(uuid.UUID(int=99))
CODE = "ABCDEF"


class FakeSio:
    def __init__(self) -> None:
        self.handlers: dict[str, Any] = {}
        self.emitted: list[Any] = []

    def on(self, event: str, handler: Any) -> None:
        self.handlers[event] = handler

    async def emit(self, event: str, data: Any, to: str) -> None:
        self.emitted.append((event, data, to))

    async def disconnect(self, sid: str) -> None:
        await self.handlers["disconnect"](sid)


class FakeAuth:
    tokens = {"t1": P1, "t2": P2, "t3": P3}

    async def authenticate(self, token: str) -> PlayerProfile:
        if token not in self.tokens:
            raise InvalidToken()
        return PlayerProfile(self.tokens[token], "name", 0, {})


class Clock:
    def __init__(self, t: float = 3.0) -> None:
        self.t = t

    def __call__(self) -> float:
        return self.t


class Recorder:
    def __init__(self, clock: Clock) -> None:
        self.clock = clock
        self.events: list[tuple[float, str, dict]] = []

    async def __call__(self, room_code, name, payload, recipients=None):
        self.events.append((self.clock.t, name, payload))

    def of(self, name: str) -> list[tuple[float, dict]]:
        return [(t, p) for t, n, p in self.events if n == name]


async def setup(passage: str = "ab"):
    clock = Clock()
    rec = Recorder(clock)
    cfg = GameConfig.defaults()
    reg = RoomRegistry(code_generator=lambda: CODE)
    room = reg.create_room(P1, "u1", 0.0)
    reg.join_room(CODE, P2, "u2", 1.0)
    for m in room.members.values():
        m.ready = True
    room.start_countdown(0.0, [("p1", passage)], random.Random(0), new_match_id=lambda: MATCH_ID)
    svc = MatchService(cfg, None, rec, clock)
    svc.register_room(room)
    await svc.begin_racing(CODE)

    sio = FakeSio()
    state = SimpleNamespace(
        auth_service=FakeAuth(),
        address_limiter=AddressRateLimiter(),
        game_config=cfg,
        settings=Settings(DATABASE_URL="x", TOKEN_HASH_KEY="y"),
    )
    server = RealtimeServer(sio, state, clock=clock)  # type: ignore[arg-type]

    sleeps: list[float] = []

    async def sleep(d: float) -> None:
        sleeps.append(d)
        clock.t += d

    deps = MatchHandlerDeps(svc, reg, rec, cfg, clock=clock, sleep=sleep)
    handlers = register_match_handlers(server, deps)
    for sid, tok in (("s1", "t1"), ("s2", "t2"), ("s3", "t3")):
        await sio.handlers["connect"](sid, {"REMOTE_ADDR": "1.1.1.1", "QUERY_STRING": ""}, {"player_token": tok})
    return SimpleNamespace(
        sio=sio, svc=svc, rec=rec, clock=clock, reg=reg, room=room, handlers=handlers, sleeps=sleeps
    )


def ks(seq: int, key: str, eid: str | None = None, **extra: Any) -> dict:
    return {"match_id": MATCH_ID, "event_id": eid or f"ev{seq}", "sequence_number": seq, "key": key, **extra}


async def test_keystroke_ack_returned() -> None:
    s = await setup()
    res = await s.sio.handlers["keystroke"]("s1", ks(1, "a"))
    assert res["outcome"] == "APPLIED"
    assert "typed_buffer" not in res  # compact ack (Req 43.19)
    assert res["buffer_length"] == 1 and res["tail"] == [{"c": "a"}]
    assert res["last_consumed_sequence"] == 1
    await s.handlers.close()
    await s.svc.unregister_room(CODE)


async def test_rejection_returned() -> None:
    s = await setup()
    res = await s.sio.handlers["keystroke"]("s1", ks(5, "a"))
    assert res["reason"] == "SEQUENCE_GAP"
    assert res["expected_sequence"] == 1
    assert s.rec.of("progress_update") == []
    await s.svc.unregister_room(CODE)


async def test_not_member_when_in_no_room() -> None:
    s = await setup()
    res = await s.sio.handlers["keystroke"]("s3", ks(1, "a", "evx"))
    assert res == {
        "event_id": "evx",
        "sequence_number": 1,
        "reason": "NOT_MEMBER",
        "last_consumed_sequence": 0,
    }
    await s.svc.unregister_room(CODE)


async def test_extra_client_fields_ignored_and_actor_from_binding() -> None:
    s = await setup()
    res = await s.sio.handlers["keystroke"](
        "s2", ks(1, "a", progress=100, wpm=999, finish=True, player_id=P1, timestamp=1)
    )
    assert res["outcome"] == "APPLIED"
    match = s.room.current_match
    assert match.players[P2].typing.last_consumed_sequence == 1
    assert match.players[P1].typing.last_consumed_sequence == 0
    await s.handlers.close()
    await s.svc.unregister_room(CODE)


async def test_invalid_payload_error() -> None:
    s = await setup()
    res = await s.sio.handlers["keystroke"]("s1", {"match_id": MATCH_ID, "event_id": "bad id!", "sequence_number": 1, "key": "a"})
    assert res["ok"] is False and res["error_code"] == "invalid_payload"
    res = await s.sio.handlers["keystroke"]("s1", {"match_id": MATCH_ID, "event_id": "e", "sequence_number": "1", "key": "a"})
    assert res["error_code"] == "invalid_payload"
    await s.svc.unregister_room(CODE)


async def test_resync_returns_authoritative_state_and_is_limited() -> None:
    s = await setup()
    await s.sio.handlers["keystroke"]("s1", ks(1, "x"))  # mistake
    res = await s.sio.handlers["resync"]("s1", {"match_id": MATCH_ID})
    assert res["ok"] is True
    assert res["typed_buffer"] == [{"c": "x"}]
    assert res["last_consumed_sequence"] == 1
    assert res["armed_character"] is None
    assert res["match_state"] == "RACING"
    assert len(res["players"]) == 2
    again = await s.sio.handlers["resync"]("s1", {"match_id": MATCH_ID})
    assert again["error_code"] == "rate_limited"
    # other player has its own budget
    other = await s.sio.handlers["resync"]("s2", {"match_id": MATCH_ID})
    assert other["ok"] is True and other["typed_buffer"] == []
    s.clock.t += 1.0
    later = await s.sio.handlers["resync"]("s1", {"match_id": MATCH_ID})
    assert later["ok"] is True
    await s.handlers.close()
    await s.svc.unregister_room(CODE)


async def test_resync_errors() -> None:
    s = await setup()
    res = await s.sio.handlers["resync"]("s3", {"match_id": MATCH_ID})
    assert res["error_code"] == "not_member"
    res = await s.sio.handlers["resync"]("s1", {"match_id": str(uuid.UUID(int=7))})
    assert res["error_code"] == "wrong_match"
    res = await s.sio.handlers["resync"]("s2", {})
    assert res["error_code"] == "invalid_payload"
    await s.svc.unregister_room(CODE)


async def test_progress_broadcast_throttled_to_100ms() -> None:
    s = await setup("abcdefgh")
    for i, ch in enumerate("abcde", start=1):
        await s.sio.handlers["keystroke"]("s1", ks(i, ch))
    await s.handlers._broadcasters[CODE].wait_idle()
    events = s.rec.of("progress_update")
    assert len(events) >= 2
    times = [t for t, _ in events]
    assert all(b - a >= 0.1 - 1e-9 for a, b in zip(times, times[1:]))
    last = events[-1][1]["players"]
    me = next(p for p in last if p["player_id"] == P1)
    assert me["progress"] == 62.5  # 5 of 8
    assert "typed_buffer" not in me
    await s.handlers.close()
    await s.svc.unregister_room(CODE)


async def test_broadcaster_pruned_when_room_disappears() -> None:
    s = await setup()
    await s.sio.handlers["keystroke"]("s1", ks(1, "a"))
    await s.handlers._broadcasters[CODE].wait_idle()
    assert CODE in s.handlers._broadcasters
    s.reg.rooms.pop(CODE)
    s.handlers._prune()
    assert CODE not in s.handlers._broadcasters
    await s.handlers.close()
    await s.svc.unregister_room(CODE)
