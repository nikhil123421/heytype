"""Socket.IO ``time_sync`` handler: lets the client measure its clock offset (Req 7.8).

Registered through ``RealtimeServer.on`` so the call is authenticated and counted
in the Event_Budget. Returns the Game_Server wall clock in epoch milliseconds.
"""

from __future__ import annotations

import time
from typing import Any, Callable

from app.realtime.server import HandlerContext, RealtimeServer, ok


def register_time_handlers(
    realtime: RealtimeServer, clock: Callable[[], float] = time.time
) -> None:
    @realtime.on("time_sync")
    async def time_sync(ctx: HandlerContext, payload: Any) -> dict[str, Any]:
        return ok(server_time_ms=int(clock() * 1000))
