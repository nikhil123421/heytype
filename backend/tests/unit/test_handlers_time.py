"""Socket.IO time_sync handler."""
from __future__ import annotations

from types import SimpleNamespace
from typing import Any

from app.config import GameConfig, Settings
from app.realtime.budget import EventBudget
from app.realtime.handlers_time import register_time_handlers
from app.realtime.server import RealtimeServer


class FakeSio:
    def __init__(self) -> None:
        self.handlers: dict[str, Any] = {}

    def on(self, event: str, handler: Any) -> None:
        self.handlers[event] = handler

    async def emit(self, *a: Any, **k: Any) -> None: ...

    async def disconnect(self, sid: str) -> None: ...


def make(bound: bool = True):
    sio = FakeSio()
    state = SimpleNamespace(
        game_config=GameConfig.defaults(), settings=Settings(DATABASE_URL="x", TOKEN_HASH_KEY="y")
    )
    server = RealtimeServer(sio, state)  # type: ignore[arg-type]
    if bound:
        server.channels.bind("s1", "p1")
        cfg = state.game_config
        server._budgets["s1"] = EventBudget(
            0.0, cfg["event_budget_per_second"], cfg["event_budget_consecutive_intervals"]
        )
    register_time_handlers(server, clock=lambda: 1234.5)
    return sio.handlers["time_sync"]


async def test_returns_server_time_ms() -> None:
    h = make()
    assert await h("s1") == {"ok": True, "server_time_ms": 1234500}


async def test_unauthenticated_sid_refused() -> None:
    h = make(bound=False)
    res = await h("nope")
    assert res["ok"] is False and res["error_code"] == "not_authenticated"
