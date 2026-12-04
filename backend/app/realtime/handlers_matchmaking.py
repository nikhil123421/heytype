"""Socket.IO matchmaking handlers (task 19.4, Requirement 42).

Client events: ``find_match``, ``cancel_match_search`` (payload ignored; the acting
Player always comes from the authenticated binding, Req 35.3 / 42.4).
Server events (``match_search_status``, ``match_found``) are emitted by
``MatchmakingService`` / ``RoomService`` through the shared notifier.

``bind_room_membership`` is the glue installed on the service: when a Matchmade_Room
is created, the CURRENT sid of both members enters the Socket.IO room named by the
Room_Code (so ``room_state`` / ``match_countdown`` broadcasts reach them); when the
room is dissolved during the Match_Found_Delay, the remaining Player's sid leaves it.
"""

from __future__ import annotations

import inspect
from dataclasses import dataclass
from typing import Any, Callable, Optional, Sequence

from app.domain.room import RoomError
from app.realtime.handlers_room import _error_ack
from app.realtime.server import HandlerContext, RealtimeServer, ok


@dataclass
class MatchmakingHandlerDeps:
    matchmaking_service: Any
    username_for: Callable[[str], Any]
    sio: Any = None


async def _maybe_await(value: Any) -> Any:
    return await value if inspect.isawaitable(value) else value


def make_room_membership_hooks(realtime: RealtimeServer, sio: Any = None):
    """Return ``(on_paired, on_dissolved)`` callbacks for ``MatchmakingService``."""
    target = sio if sio is not None else realtime.sio

    async def on_paired(room_code: str, player_ids: Sequence[str]) -> None:
        for pid in player_ids:
            sid = realtime.channels.sid_for(pid)
            if sid is not None:
                await _maybe_await(target.enter_room(sid, room_code))

    async def on_dissolved(room_code: str, remaining_player_id: str) -> None:
        sid = realtime.channels.sid_for(remaining_player_id)
        if sid is not None:
            await _maybe_await(target.leave_room(sid, room_code))

    return on_paired, on_dissolved


def register_matchmaking_handlers(realtime: RealtimeServer, deps: MatchmakingHandlerDeps) -> None:
    svc = deps.matchmaking_service

    @realtime.on("find_match")
    async def find_match(ctx: HandlerContext, data: Any) -> dict[str, Any]:
        username = await _maybe_await(deps.username_for(ctx.player_id))
        raw_loadout = data.get("loadout") if isinstance(data, dict) else None
        loadout = (
            tuple(str(p) for p in raw_loadout[:8])
            if isinstance(raw_loadout, list) and all(isinstance(p, str) for p in raw_loadout)
            else None
        )
        try:
            if loadout is not None:
                res = await svc.find_match(ctx.player_id, username, ctx.sid, loadout=loadout)
            else:
                res = await svc.find_match(ctx.player_id, username, ctx.sid)
        except RoomError as exc:
            return _error_ack(exc)
        return ok(**{k: v for k, v in res.items() if k != "ok"})

    @realtime.on("cancel_match_search")
    async def cancel_match_search(ctx: HandlerContext, _data: Any) -> dict[str, Any]:
        try:
            res = await svc.cancel_match_search(ctx.player_id)
        except RoomError as exc:
            return _error_ack(exc)
        return ok(**{k: v for k, v in res.items() if k != "ok"})
