"""Socket.IO room handlers and the notifier adapter (task 11.2).

Client events: ``create_room``, ``join_room``, ``leave_room``, ``toggle_ready``,
``set_loadout``, ``request_rematch``. Server broadcasts (``room_state``, ``match_countdown``,
``countdown_cancelled``, ``match_started``, ``room_returned_to_lobby``) are
produced by ``RoomService``/``MatchService`` and delivered by the notifier
returned from ``make_notifier``.

Requirements 3.1, 3.3, 4.1-4.4, 5.2, 6.1, 6.5, 7.1, 7.3, 7.5, 35.3, 40.4.

Wiring (task 12.3)
------------------
1. ``channels`` must exist before the services: build the notifier from the
   RealtimeServer's registry, e.g.::

       notifier = make_notifier(sio, lambda: realtime.channels)

   and pass it to ``MatchService``/``RoomService`` (the lambda lets the
   notifier be created before ``RealtimeServer``).
2. After constructing ``RealtimeServer``, call
   ``register_room_handlers(realtime, RoomHandlerDeps(room_service=...,
   username_for=...))``.
3. ``username_for(player_id) -> str`` (sync or async) must return the Player's
   Username; the handshake does not keep it, so 12.3 supplies a lookup.
4. The Network_Address for the join limit is read from
   ``sio.get_environ(sid)`` with the configured trusted forwarded header;
   ``address_for(sid)`` in the deps overrides that.
"""

from __future__ import annotations

import inspect
from dataclasses import dataclass
from typing import Any, Callable, Optional, Sequence, Union

from app.domain.ai import is_bot_id
from app.domain.room import AlreadyInRoom, RoomError
from app.realtime.auth import ChannelRegistry, address_from_environ
from app.realtime.server import HandlerContext, RealtimeServer, err, ok
from app.schemas.room_schemas import JoinRoomPayload, SetLoadoutPayload, ToggleReadyPayload

UNKNOWN_ADDRESS = "unknown"


@dataclass
class RoomHandlerDeps:
    """What the room handlers need from the application."""

    room_service: Any
    username_for: Callable[[str], Any]
    # Optional override: sid -> Network_Address.
    address_for: Optional[Callable[[str], str]] = None
    # Optional override of the sio used for room membership (default: realtime.sio).
    sio: Any = None


async def _maybe_await(value: Any) -> Any:
    return await value if inspect.isawaitable(value) else value


def make_notifier(
    sio: Any,
    channels: Union[ChannelRegistry, Callable[[], ChannelRegistry]],
):
    """Notifier adapter ``(room_code, event, payload, recipients)`` -> Socket.IO.

    Without recipients the event goes to the Socket.IO room named by the
    Room_Code. With recipients (Player ids; an unknown id is treated as a sid)
    it goes to each recipient's current channel only.
    """

    def registry() -> ChannelRegistry:
        return channels() if callable(channels) else channels

    async def notifier(
        room_code: str,
        event_name: str,
        payload: dict[str, Any],
        recipients: Optional[Sequence[str]] = None,
    ) -> None:
        if recipients is None:
            await sio.emit(event_name, payload, room=room_code)
            return
        reg = registry()
        for r in recipients:
            if is_bot_id(r):  # a bot has no channel
                continue
            sid = reg.sid_for(r) or r
            await sio.emit(event_name, payload, to=sid)

    return notifier


def _error_ack(exc: RoomError) -> dict[str, Any]:
    extra: dict[str, Any] = {}
    if isinstance(exc, AlreadyInRoom):
        extra["room_code"] = exc.room_code
    return err(exc.code, str(exc), **extra)


def register_room_handlers(realtime: RealtimeServer, deps: RoomHandlerDeps) -> None:
    """Register the room events on ``realtime``."""
    rs = deps.room_service
    sio = deps.sio if deps.sio is not None else realtime.sio

    async def enter(sid: str, code: str) -> None:
        await _maybe_await(sio.enter_room(sid, code))

    async def leave(sid: str, code: str) -> None:
        await _maybe_await(sio.leave_room(sid, code))

    def address(sid: str) -> str:
        if deps.address_for is not None:
            return deps.address_for(sid)
        try:
            environ = sio.get_environ(sid)
        except Exception:
            environ = None
        if not environ:
            return UNKNOWN_ADDRESS
        settings = getattr(realtime.state, "settings", None)
        header = getattr(settings, "trusted_forwarded_header", None)
        return address_from_environ(environ, header)

    @realtime.on("create_room")
    async def create_room(ctx: HandlerContext, _data: Any) -> dict[str, Any]:
        username = await _maybe_await(deps.username_for(ctx.player_id))
        try:
            view = await rs.create_room(ctx.player_id, username, ctx.sid)
        except RoomError as exc:
            return _error_ack(exc)
        await enter(ctx.sid, view["room_code"])
        return ok(**view)

    @realtime.on("join_room", JoinRoomPayload)
    async def join_room(ctx: HandlerContext, payload: JoinRoomPayload) -> dict[str, Any]:
        username = await _maybe_await(deps.username_for(ctx.player_id))
        try:
            view = await rs.join_room(
                payload.room_code, ctx.player_id, username, address(ctx.sid), ctx.sid
            )
        except RoomError as exc:
            return _error_ack(exc)
        await enter(ctx.sid, view["room_code"])
        return ok(**view)

    @realtime.on("leave_room")
    async def leave_room(ctx: HandlerContext, _data: Any) -> dict[str, Any]:
        code = rs.registry.room_code_of(ctx.player_id)
        try:
            await rs.leave_room(ctx.player_id)
        except RoomError as exc:
            return _error_ack(exc)
        if code is not None:
            await leave(ctx.sid, code)
        return ok()

    @realtime.on("toggle_ready", ToggleReadyPayload)
    async def toggle_ready(ctx: HandlerContext, payload: ToggleReadyPayload) -> dict[str, Any]:
        try:
            await rs.toggle_ready(ctx.player_id, payload.ready)
        except RoomError as exc:
            return _error_ack(exc)
        return ok()

    @realtime.on("set_loadout", SetLoadoutPayload)
    async def set_loadout(ctx: HandlerContext, payload: SetLoadoutPayload) -> dict[str, Any]:
        """Req 45.6-45.8. Ack: ``{ok: true, loadout: [...]}`` or an error ack whose
        ``error_code`` is LOADOUT_INVALID, NOT_IN_LOBBY or not_a_member."""
        try:
            stored = await rs.set_loadout(ctx.player_id, payload.powers)
        except RoomError as exc:
            return _error_ack(exc)
        return ok(loadout=stored)

    @realtime.on("request_rematch")
    async def request_rematch(ctx: HandlerContext, _data: Any) -> dict[str, Any]:
        try:
            await rs.request_rematch(ctx.player_id)
        except RoomError as exc:
            return _error_ack(exc)
        return ok()
