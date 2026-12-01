"""Socket.IO server: handshake auth, binding, Event_Budget, validation (11.1)."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
import socketio
from pydantic import BaseModel, StrictInt

from app.api.rate_limits import AddressRateLimiter
from app.config import GameConfig, Settings
from app.realtime.auth import (
    ChannelRegistry,
    address_from_environ,
    extract_handshake_token,
)
from app.realtime.budget import EventBudget
from app.realtime.server import RealtimeServer, allowed_origins, create_sio, err, ok
from app.repositories.players_repo import PlayerProfile
from app.services.auth_service import InvalidToken


class FakeSio:
    def __init__(self) -> None:
        self.handlers: dict[str, Any] = {}
        self.emitted: list[tuple[str, Any, str]] = []
        self.disconnected: list[str] = []

    def on(self, event: str, handler: Any) -> None:
        self.handlers[event] = handler

    async def emit(self, event: str, data: Any, to: str) -> None:
        self.emitted.append((event, data, to))

    async def disconnect(self, sid: str) -> None:
        self.disconnected.append(sid)
        # real server fires the disconnect handler for that sid
        await self.handlers["disconnect"](sid)


class FakeAuth:
    def __init__(self) -> None:
        self.tokens = {"good-a": "player-a", "good-b": "player-b"}

    async def authenticate(self, token: str) -> PlayerProfile:
        if token not in self.tokens:
            raise InvalidToken()
        return PlayerProfile(self.tokens[token], "name", 0, {})


class FakeJobs:
    def __init__(self) -> None:
        self.activity: list[Any] = []
        self.forgotten: list[Any] = []

    def record_activity(self, key: Any) -> None:
        self.activity.append(key)

    def forget_channel(self, key: Any) -> None:
        self.forgotten.append(key)


class Clock:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


def make(**kw: Any):
    sio = FakeSio()
    state = SimpleNamespace(
        auth_service=FakeAuth(),
        address_limiter=AddressRateLimiter(),
        game_config=GameConfig.defaults(),
        settings=Settings(DATABASE_URL="x", TOKEN_HASH_KEY="y"),
    )
    clock = Clock()
    server = RealtimeServer(sio, state, clock=clock, **kw)  # type: ignore[arg-type]
    return server, sio, state, clock


def environ(addr: str = "1.2.3.4", query: str = "") -> dict:
    return {"REMOTE_ADDR": addr, "QUERY_STRING": query}


# ------------------------------------------------------------------ handshake


async def test_connect_refused_without_token() -> None:
    server, sio, *_ = make()
    for auth in (None, {}, {"player_token": ""}, "garbage"):
        with pytest.raises(socketio.exceptions.ConnectionRefusedError):
            await sio.handlers["connect"]("s1", environ(), auth)
    assert len(server.channels) == 0


async def test_connect_refused_with_bad_token() -> None:
    server, sio, *_ = make()
    with pytest.raises(socketio.exceptions.ConnectionRefusedError) as ei:
        await sio.handlers["connect"]("s1", environ(), {"player_token": "nope"})
    assert "nope" not in str(ei.value)
    assert len(server.channels) == 0


async def test_token_in_query_string_is_ignored() -> None:
    server, sio, *_ = make()
    with pytest.raises(socketio.exceptions.ConnectionRefusedError):
        await sio.handlers["connect"]("s1", environ(query="player_token=good-a&token=good-a"), None)
    assert len(server.channels) == 0


async def test_connect_accepted_binds_sid() -> None:
    server, sio, *_ = make()
    await sio.handlers["connect"]("s1", environ(), {"player_token": "good-a"})
    assert server.channels.player_for("s1") == "player-a"
    assert server.channels.sid_for("player-a") == "s1"


async def test_invalid_token_handshakes_are_rate_limited_per_address() -> None:
    _, sio, state, _ = make()
    limit = state.game_config["invalid_token_limit"]
    for _ in range(limit):
        with pytest.raises(socketio.exceptions.ConnectionRefusedError) as ei:
            await sio.handlers["connect"]("s", environ("9.9.9.9"), {"token": "bad"})
        assert ei.value.args[0] == "unauthorized"
    with pytest.raises(socketio.exceptions.ConnectionRefusedError) as ei:
        await sio.handlers["connect"]("s", environ("9.9.9.9"), {"token": "bad"})
    assert ei.value.args[0] == "rate_limited"


def test_address_uses_trusted_header_only_when_configured() -> None:
    env = {"REMOTE_ADDR": "5.5.5.5", "HTTP_X_FORWARDED_FOR": "1.1.1.1, 2.2.2.2"}
    assert address_from_environ(env, None) == "5.5.5.5"
    assert address_from_environ(env, "X-Forwarded-For") == "2.2.2.2"


def test_extract_token_only_from_auth_mapping() -> None:
    assert extract_handshake_token({"player_token": "t"}) == "t"
    assert extract_handshake_token({"token": "t"}) == "t"
    assert extract_handshake_token("t") is None
    assert extract_handshake_token({"player_token": 5}) is None


# -------------------------------------------------------------------- binding


async def test_second_connection_rebinds_and_closes_older_sid() -> None:
    hooks: list[Any] = []
    server, sio, *_ = make(
        on_connect=lambda p, s, d: hooks.append(("c", p, s, d)),
        on_disconnect=lambda p, s: hooks.append(("d", p, s)),
    )
    await sio.handlers["connect"]("old", environ(), {"player_token": "good-a"})
    await sio.handlers["connect"]("new", environ(), {"player_token": "good-a"})
    assert sio.disconnected == ["old"]
    assert server.channels.sid_for("player-a") == "new"
    assert server.channels.player_for("old") is None
    # old sid's disconnect did not unbind the new one nor fire the hook
    assert server.channels.player_for("new") == "player-a"
    assert ("d", "player-a", "old") not in hooks
    assert ("c", "player-a", "new", "old") in hooks
    await sio.handlers["disconnect"]("new")
    assert ("d", "player-a", "new") in hooks


def test_registry_stale_unbind_is_noop() -> None:
    reg = ChannelRegistry()
    reg.bind("s1", "p")
    assert reg.bind("s2", "p") == "s1"
    assert reg.unbind("s1") is None
    assert reg.sid_for("p") == "s2"
    assert reg.unbind("s2") == "p"


# --------------------------------------------------------------- Event_Budget


def test_budget_100_accepted_101st_dropped_one_error() -> None:
    b = EventBudget(0.0, 100, 5)
    assert all(b.record(0.1).accepted for _ in range(100))
    v = b.record(0.2)
    assert not v.accepted and v.send_error
    v2 = b.record(0.3)
    assert not v2.accepted and not v2.send_error
    nxt = b.record(1.1)  # new interval
    assert nxt.accepted


def test_budget_five_consecutive_intervals_disconnect() -> None:
    b = EventBudget(0.0, 2, 5)
    results = []
    for sec in range(5):
        for _ in range(2):
            b.record(sec + 0.1)
        results.append(b.record(sec + 0.5))
    assert [r.disconnect for r in results] == [False, False, False, False, True]


def test_budget_four_then_quiet_interval_does_not_disconnect() -> None:
    b = EventBudget(0.0, 2, 5)
    for sec in range(4):
        for _ in range(3):
            b.record(sec + 0.1)
    # interval 4 has only in-budget traffic, interval 5.. exceeds again
    assert b.record(4.1).accepted
    for sec in (5, 6, 7, 8):
        for _ in range(2):
            b.record(sec + 0.1)
        assert not b.record(sec + 0.5).disconnect


def test_budget_skipped_interval_breaks_streak() -> None:
    b = EventBudget(0.0, 1, 3)
    for sec in (0, 1):
        b.record(sec + 0.1)
        b.record(sec + 0.2)
    # interval 2 has no events at all, then exceed in 3
    b.record(3.1)
    assert not b.record(3.2).disconnect


async def test_server_budget_drops_emits_once_and_disconnects() -> None:
    server, sio, state, clock = make()
    state.game_config = GameConfig.from_mapping(
        {"event_budget_per_second": 3, "event_budget_consecutive_intervals": 2}
    )
    calls: list[Any] = []

    @server.on("ping_test")
    async def h(ctx, payload):  # noqa: ANN001
        calls.append(payload)
        return ok()

    await sio.handlers["connect"]("s1", environ(), {"player_token": "good-a"})
    w = sio.handlers["ping_test"]
    for i in range(3):
        assert await w("s1", i) == {"ok": True}
    for i in range(5):
        assert await w("s1", i) is None
    assert calls == [0, 1, 2]
    assert [e[0] for e in sio.emitted] == ["event_budget_exceeded"]
    assert sio.disconnected == []
    clock.t += 1.0
    for _ in range(4):
        await w("s1", 0)
    assert sio.disconnected == ["s1"]
    assert server.channels.player_for("s1") is None


async def test_catch_all_counts_unknown_events() -> None:
    server, sio, *_ = make()
    await sio.handlers["connect"]("s1", environ(), {"player_token": "good-a"})
    res = await sio.handlers["*"]("mystery", "s1", {})
    assert res["error_code"] == "unknown_event"


async def test_unbound_sid_events_rejected() -> None:
    server, sio, *_ = make()

    @server.on("x")
    async def h(ctx, payload):  # noqa: ANN001
        raise AssertionError("must not run")

    res = await sio.handlers["x"]("ghost", {})
    assert res["error_code"] == "not_authenticated"


async def test_record_activity_called_for_every_event() -> None:
    jobs = FakeJobs()
    server, sio, *_ = make(jobs=jobs)

    @server.on("x")
    async def h(ctx, payload):  # noqa: ANN001
        return ok()

    await sio.handlers["connect"]("s1", environ(), {"player_token": "good-a"})
    await sio.handlers["x"]("s1", {})
    await sio.handlers["x"]("s1", {})
    assert jobs.activity == ["s1", "s1"]
    await sio.handlers["disconnect"]("s1")
    assert jobs.forgotten == ["s1"]


# ----------------------------------------------------------------- validation


class _Payload(BaseModel):
    n: StrictInt


async def test_payload_validation_error_does_not_echo_value() -> None:
    server, sio, *_ = make()
    seen: list[Any] = []

    @server.on("v", model=_Payload)
    async def h(ctx, payload):  # noqa: ANN001
        seen.append(payload.n)
        return ok(n=payload.n)

    await sio.handlers["connect"]("s1", environ(), {"player_token": "good-a"})
    secret = "SUPER-SECRET-VALUE"
    res = await sio.handlers["v"]("s1", {"n": secret})
    assert res["ok"] is False and res["error_code"] == "invalid_payload"
    assert secret not in repr(res)
    bad = await sio.handlers["v"]("s1", "not-a-dict")
    assert bad["error_code"] == "invalid_payload"
    assert seen == []
    assert await sio.handlers["v"]("s1", {"n": 4}) == {"ok": True, "n": 4}


async def test_handler_exception_returns_generic_error() -> None:
    server, sio, *_ = make()

    @server.on("boom")
    async def h(ctx, payload):  # noqa: ANN001
        raise RuntimeError("secret detail")

    await sio.handlers["connect"]("s1", environ(), {"player_token": "good-a"})
    res = await sio.handlers["boom"]("s1", {})
    assert res["error_code"] == "internal_error" and "secret" not in repr(res)


def test_ack_helpers() -> None:
    assert ok(a=1) == {"ok": True, "a": 1}
    r = err("code", "msg")
    assert r == {"ok": False, "error_code": "code", "message": "msg"}


# ----------------------------------------------------------------------- CORS


def test_origin_allow_list_from_settings_never_wildcard() -> None:
    s = Settings(DATABASE_URL="x", TOKEN_HASH_KEY="y", CORS_ORIGINS="https://a.example, *,https://b.example")
    assert allowed_origins(s) == ["https://a.example", "https://b.example"]
    sio = create_sio(s)
    assert sio.eio.cors_allowed_origins == ["https://a.example", "https://b.example"]
    assert sio.eio.cors_allowed_origins != "*"


def test_empty_origins_is_not_wildcard() -> None:
    sio = create_sio(Settings(DATABASE_URL="x", TOKEN_HASH_KEY="y", CORS_ORIGINS=""))
    assert sio.eio.cors_allowed_origins in (None, [])


def test_main_exposes_sio_and_asgi_app() -> None:
    from app.main import asgi_app, sio

    assert isinstance(sio, socketio.AsyncServer)
    assert asgi_app is not None


def test_transport_heartbeat_detects_silent_channel_within_10s() -> None:
    # Req 23.6: liveness comes from Engine.IO ping/pong, so an idle but connected
    # player (no app events) is never dropped, while a dead channel is within 10 s.
    sio = create_sio(Settings(DATABASE_URL="x", TOKEN_HASH_KEY="y", CORS_ORIGINS=""))
    assert sio.eio.ping_interval + sio.eio.ping_timeout <= 10


def test_main_does_not_drop_channels_on_app_event_silence() -> None:
    import inspect

    import app.main as main

    src = inspect.getsource(main.build_services)
    assert "on_drop=None" in src
