"""Power handlers over the real RealtimeServer and PowerService (task 11.4)."""

from __future__ import annotations

import random
import uuid
from types import SimpleNamespace
from typing import Any

from app.api.rate_limits import AddressRateLimiter
from app.config import POWERS, GameConfig, Settings
from app.domain.room import RoomRegistry
from app.realtime.handlers_power import register_power_handlers
from app.realtime.server import RealtimeServer
from app.repositories.players_repo import PlayerProfile
from app.services.match_service import MatchService
from app.services.power_service import PowerService

P1 = str(uuid.UUID(int=1))
P2 = str(uuid.UUID(int=2))
P3 = str(uuid.UUID(int=3))
OUT = str(uuid.UUID(int=4))  # authenticated but in no room
MATCH_ID = str(uuid.UUID(int=99))
FLIP = "MIRROR_CURSE"


class FakeSio:
    def __init__(self) -> None:
        self.handlers: dict[str, Any] = {}

    def on(self, event: str, handler: Any) -> None:
        self.handlers[event] = handler

    async def emit(self, event: str, data: Any, to: str) -> None:
        pass

    async def disconnect(self, sid: str) -> None:
        await self.handlers["disconnect"](sid)


class FakeAuth:
    async def authenticate(self, token: str) -> PlayerProfile:
        return PlayerProfile(token, "name", 0, {})


class Clock:
    t = 3.0

    def __call__(self) -> float:
        return self.t


class Notifier:
    def __init__(self) -> None:
        self.events: list[tuple[str, dict]] = []

    async def __call__(self, room_code, name, payload, recipients=None):
        self.events.append((name, payload))


class FakeInventory:
    def __init__(self, charges: dict) -> None:
        self.charges = charges

    async def get_charges(self, conn, player_id, power):
        return self.charges.get((player_id, power), 0)

    async def deduct_one_charge(self, conn, player_id, power):
        n = self.charges.get((player_id, power), 0)
        if n < 1:
            return None
        self.charges[(player_id, power)] = n - 1
        return n - 1


class _Ctx:
    def __init__(self, v=None):
        self.v = v

    async def __aenter__(self):
        return self.v

    async def __aexit__(self, *a):
        return False


class FakeConn:
    def transaction(self, **kw):
        return _Ctx()


class FakePool:
    def acquire(self):
        return _Ctx(FakeConn())


async def setup(charges=None):
    clock = Clock()
    notifier = Notifier()
    cfg = GameConfig.defaults()
    ms = MatchService(cfg, None, notifier, clock)
    reg = RoomRegistry(code_generator=lambda: "ABCDEF")
    room = reg.create_room(P1, "u1", 0.0)
    reg.join_room("ABCDEF", P2, "u2", 1.0)
    reg.join_room("ABCDEF", P3, "u3", 2.0)
    for m in room.members.values():
        m.ready = True
        m.sid = f"sid-{m.player_id[-1]}"
    room.start_countdown(0.0, [("p1", "ab")], random.Random(0), new_match_id=lambda: MATCH_ID)
    room.current_match.loadout_snapshots = {pid: tuple(POWERS) for pid in room.members}
    ms.register_room(room)
    await ms.begin_racing("ABCDEF")
    notifier.events.clear()
    inv = FakeInventory(charges if charges is not None else {(uuid.UUID(P1), FLIP): 5})
    ps = PowerService(ms, FakePool(), cfg, inv, to_epoch_ms=lambda t: int(t * 1000))
    sio = FakeSio()
    state = SimpleNamespace(
        auth_service=FakeAuth(),
        address_limiter=AddressRateLimiter(),
        game_config=cfg,
        settings=Settings(DATABASE_URL="x", TOKEN_HASH_KEY="y"),
    )
    rt = RealtimeServer(sio, state, clock=clock)  # type: ignore[arg-type]
    register_power_handlers(rt, SimpleNamespace(power_service=ps, registry=reg))
    for sid, pid in (("s1", P1), ("s4", OUT)):
        await sio.handlers["connect"](sid, {"REMOTE_ADDR": "1.1.1.1", "QUERY_STRING": ""}, {"player_token": pid})
    return sio, ms, room, notifier, inv


def payload(rid="req-00001", power=FLIP, target=P2, match=MATCH_ID, **extra):
    return {
        "match_id": match,
        "activation_request_id": rid,
        "power": power,
        "target_player_id": target,
        **extra,
    }


async def test_success_ack_and_effect_started_broadcast():
    sio, ms, room, notifier, inv = await setup()
    ack = await sio.handlers["activate_power"]("s1", payload())
    assert ack["ok"] is True
    assert ack["power"] == FLIP and ack["target_player_id"] == P2
    assert ack["start_time"] == 3000 and ack["expiry_time"] == 8000 and ack["charges"] == 4
    assert notifier.events == [
        (
            "effect_started",
            {
                "power": FLIP,
                "caster_id": P1,
                "target_id": P2,
                "start_time": 3000,
                "expiry_time": 8000,
            },
        )
    ]
    await ms.unregister_room("ABCDEF")


async def test_rejection_reasons_are_surfaced():
    sio, ms, room, notifier, inv = await setup()
    h = sio.handlers["activate_power"]
    cases = [
        (payload("req-wrong01", match=str(uuid.UUID(int=5))), "WRONG_MATCH"),
        (payload("req-badpow1", power="NOPE"), "INVALID_POWER"),
        (payload("req-self001", target=P1), "INVALID_TARGET"),
        (payload("req-nochrg1", power="SHADOW_FLICKER"), "NO_CHARGE"),
    ]
    for data, reason in cases:
        assert await h("s1", data) == {"ok": False, "reason": reason}
    assert notifier.events == []
    assert inv.charges[(uuid.UUID(P1), FLIP)] == 5
    first = await h("s1", payload("req-dup0001"))
    again = await h("s1", payload("req-dup0001"))
    assert again == {"ok": False, "reason": "DUPLICATE_REQUEST", "original": first}
    cool = await h("s1", payload("req-cool001", target=P3))
    assert cool["reason"] == "COOLDOWN"
    await ms.unregister_room("ABCDEF")


async def test_rate_limit_surfaces_rate_limited():
    sio, ms, *_ = await setup()
    h = sio.handlers["activate_power"]
    for i in range(10):
        assert (await h("s1", payload(f"req-rate{i:04d}", power="NOPE")))["reason"] == "INVALID_POWER"
    assert (await h("s1", payload("req-rate9999", power="NOPE")))["reason"] == "RATE_LIMITED"
    await ms.unregister_room("ABCDEF")


async def test_caster_field_in_payload_is_ignored():
    sio, ms, room, notifier, inv = await setup(
        {(uuid.UUID(P1), FLIP): 2, (uuid.UUID(P3), FLIP): 2}
    )
    ack = await sio.handlers["activate_power"](
        "s1", payload(caster_id=P3, caster=P3, player_id=P3)
    )
    assert ack["ok"] is True
    assert notifier.events[0][1]["caster_id"] == P1
    assert inv.charges[(uuid.UUID(P1), FLIP)] == 1
    assert inv.charges[(uuid.UUID(P3), FLIP)] == 2
    await ms.unregister_room("ABCDEF")


async def test_invalid_payload_rejected_without_echo():
    sio, ms, room, notifier, inv = await setup()
    h = sio.handlers["activate_power"]
    for bad in (
        payload("short"),
        payload("bad id with spaces!"),
        payload("x" * 65),
        {"match_id": MATCH_ID},
        None,
    ):
        ack = await h("s1", bad)
        assert ack["ok"] is False and ack["error_code"] == "invalid_payload"
        assert "short" not in str(ack) and "spaces" not in str(ack)
    assert notifier.events == []
    await ms.unregister_room("ABCDEF")


async def test_not_member_when_not_in_a_room():
    sio, ms, room, notifier, inv = await setup()
    ack = await sio.handlers["activate_power"]("s4", payload())
    assert ack == {"ok": False, "reason": "NOT_MEMBER"}
    assert notifier.events == []
    await ms.unregister_room("ABCDEF")


async def test_unauthenticated_channel_gets_not_authenticated():
    sio, ms, *_ = await setup()
    ack = await sio.handlers["activate_power"]("unbound", payload())
    assert ack["ok"] is False and ack["error_code"] == "not_authenticated"
    await ms.unregister_room("ABCDEF")

async def test_self_power_payload_may_omit_target_and_ack_omits_it():
    sio, ms, room, notifier, inv = await setup({(uuid.UUID(P1), "ADRENALINE_RUSH"): 2})
    data = {"match_id": MATCH_ID, "activation_request_id": "req-self01", "power": "ADRENALINE_RUSH"}
    ack = await sio.handlers["activate_power"]("s1", data)
    assert ack["ok"] is True and "target_player_id" not in ack and ack["charges"] == 1
    assert notifier.events[0][1]["target_id"] == P1
    await ms.unregister_room("ABCDEF")


async def test_self_power_ignores_a_target_in_the_payload():
    sio, ms, room, notifier, inv = await setup({(uuid.UUID(P1), "IRON_WILL"): 2})
    ack = await sio.handlers["activate_power"]("s1", payload("req-self02", power="IRON_WILL", target=P2))
    assert ack["ok"] is True
    assert room.current_match.players[P1].ward is not None
    assert room.current_match.players[P2].ward is None
    await ms.unregister_room("ABCDEF")


async def test_offensive_power_without_target_is_invalid_target():
    sio, ms, room, notifier, inv = await setup()
    data = {"match_id": MATCH_ID, "activation_request_id": "req-notgt01", "power": FLIP}
    assert await sio.handlers["activate_power"]("s1", data) == {"ok": False, "reason": "INVALID_TARGET"}
    await ms.unregister_room("ABCDEF")


async def test_exorcism_without_a_curse_surfaces_no_active_curse():
    sio, ms, room, notifier, inv = await setup({(uuid.UUID(P1), "EXORCISM"): 1})
    data = {"match_id": MATCH_ID, "activation_request_id": "req-exor01", "power": "EXORCISM"}
    assert await sio.handlers["activate_power"]("s1", data) == {"ok": False, "reason": "NO_ACTIVE_CURSE"}
    assert inv.charges[(uuid.UUID(P1), "EXORCISM")] == 1
    await ms.unregister_room("ABCDEF")
