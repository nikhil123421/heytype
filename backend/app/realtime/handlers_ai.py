"""Socket.IO vs-AI handler: ``start_ai_match``.

Client -> server ``start_ai_match`` ``{difficulty: "EASY"|"MEDIUM"|"HARD", loadout?: [..]}``.
Ack: ``{ok: true, room_id, room_code, ...room_state_view}`` or
``{ok: false, error_code}`` with ``already_in_room`` (plus ``room_code``), ``searching``
(the Player is in the matchmaking queue), ``invalid_payload``, ``LOADOUT_INVALID``.

The Room is private (mode "AI", not joinable by code, not matchmade). The Countdown
starts about 0.35 s after the ack, so the client can register its listeners first.
Server events afterwards are the normal ones: ``room_state``, ``match_countdown``,
``loadout_snapshot``, ``match_started``, ``progress_update``, ``winner_declared``,
``match_results``. Rematch uses ``request_rematch`` (restarts the Countdown vs the
same bot); ``leave_room`` destroys the Room.
"""

from __future__ import annotations

import inspect
from dataclasses import dataclass
from typing import Any, Callable

from app.domain.room import AlreadySearching, RoomError
from app.realtime.handlers_room import _error_ack
from app.realtime.server import HandlerContext, RealtimeServer, err, ok
from app.schemas.room_schemas import StartAiMatchPayload

ERR_SEARCHING = "searching"


@dataclass
class AiHandlerDeps:
    ai_service: Any
    username_for: Callable[[str], Any]


async def _maybe_await(value: Any) -> Any:
    return await value if inspect.isawaitable(value) else value


def register_ai_handlers(realtime: RealtimeServer, deps: AiHandlerDeps) -> None:
    @realtime.on("start_ai_match", StartAiMatchPayload)
    async def start_ai_match(ctx: HandlerContext, payload: StartAiMatchPayload) -> dict[str, Any]:
        username = await _maybe_await(deps.username_for(ctx.player_id))
        try:
            view = await deps.ai_service.start_ai_match(
                ctx.player_id, username, ctx.sid, payload.difficulty, payload.loadout
            )
        except AlreadySearching:
            return err(ERR_SEARCHING, "You are searching for a match.")
        except RoomError as exc:
            return _error_ack(exc)
        return ok(room_id=view["room_code"], **view)
