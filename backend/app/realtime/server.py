"""Socket.IO server: construction, handshake, binding, Event_Budget, helpers.

Contains no game logic. Handlers (tasks 11.2-11.5) register through
``RealtimeServer.on`` (or a ``register_handlers(server)`` function) and get
binding lookup, activity recording, the Event_Budget and payload validation
automatically. Req 23.7, 33.3, 35.2-35.5, 40.1-40.3.
"""

from __future__ import annotations

import inspect
import logging
import time
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Optional

import socketio
from pydantic import BaseModel, ValidationError

from app.config import Settings
from app.realtime.auth import (
    ChannelRegistry,
    HandshakeRefused,
    authenticate_handshake,
)
from app.realtime.budget import EventBudget

logger = logging.getLogger("hextype.realtime")

EVENT_BUDGET_EXCEEDED = "event_budget_exceeded"

ERR_NOT_MEMBER = "not_authenticated"
ERR_INVALID_PAYLOAD = "invalid_payload"
ERR_UNKNOWN_EVENT = "unknown_event"
ERR_INTERNAL = "internal_error"

PING_INTERVAL_SECONDS = 5
PING_TIMEOUT_SECONDS = 5


def ok(**data: Any) -> dict[str, Any]:
    """Uniform success ack."""
    return {"ok": True, **data}


def err(error_code: str, message: str = "Request rejected.", **extra: Any) -> dict[str, Any]:
    """Uniform error ack/payload. ``message`` must never echo client values."""
    return {"ok": False, "error_code": error_code, "message": message, **extra}


def allowed_origins(settings: Settings) -> list[str]:
    """Origin allow-list from CORS_ORIGINS; a wildcard is never honoured (Req 35.5)."""
    return [o for o in settings.cors_origins_list if o != "*"]


def create_sio(settings: Optional[Settings] = None) -> socketio.AsyncServer:
    """AsyncServer: websocket-only, origins from settings, no wildcard.

    An empty list falls back to the library default of same-origin only.
    """
    settings = settings or Settings()
    origins = allowed_origins(settings)
    return socketio.AsyncServer(
        async_mode="asgi",
        cors_allowed_origins=origins or None,
        transports=["websocket"],
        # Req 23.6: a channel that stops answering transport pings is dropped
        # within PING_INTERVAL + PING_TIMEOUT (10 s). Liveness is judged by
        # ping/pong, not by app events, so an idle but connected player is kept.
        ping_interval=PING_INTERVAL_SECONDS,
        ping_timeout=PING_TIMEOUT_SECONDS,
    )


@dataclass
class HandlerContext:
    """What a handler knows about the caller, derived from the binding only."""

    sid: str
    player_id: str


Handler = Callable[[HandlerContext, Any], Awaitable[Any]]


class RealtimeServer:
    """Wraps an AsyncServer with auth, binding and budget enforcement.

    ``state`` is the FastAPI ``app.state`` (read lazily so the lifespan can
    populate it after import). Optional ``background_jobs`` there (or passed
    in) receives ``record_activity``. ``on_connect(player_id, sid, displaced_sid)``
    and ``on_disconnect(player_id, sid)`` are hooks for 11.6; ``on_disconnect``
    fires only when the sid was the Player's current channel.
    """

    def __init__(
        self,
        sio: socketio.AsyncServer,
        state: Any,
        *,
        jobs: Any = None,
        clock: Callable[[], float] = time.monotonic,
        on_connect: Optional[Callable[[str, str, Optional[str]], Any]] = None,
        on_disconnect: Optional[Callable[[str, str], Any]] = None,
    ) -> None:
        self.sio = sio
        self.state = state
        self._jobs = jobs
        self._clock = clock
        self.on_connect = on_connect
        self.on_disconnect = on_disconnect
        self.channels = ChannelRegistry()
        self._budgets: dict[str, EventBudget] = {}
        # sid -> (profile, auth payload) of live handshakes, for the lifecycle hooks (11.6).
        self.handshakes: dict[str, tuple[Any, Any]] = {}
        self._register_core()

    # ------------------------------------------------------------- plumbing

    @property
    def jobs(self) -> Any:
        return self._jobs if self._jobs is not None else getattr(self.state, "background_jobs", None)

    def _register_core(self) -> None:
        self.sio.on("connect", self._connect)
        self.sio.on("disconnect", self._disconnect)
        self.sio.on("*", self._catch_all)

    @staticmethod
    async def _call_hook(hook: Optional[Callable[..., Any]], *args: Any) -> None:
        if hook is None:
            return
        try:
            res = hook(*args)
            if inspect.isawaitable(res):
                await res
        except Exception:
            logger.exception("realtime hook failed")

    # ------------------------------------------------------------ connection

    async def _connect(self, sid: str, environ: dict, auth: Any = None) -> None:
        try:
            profile = await authenticate_handshake(environ, auth, self.state)
        except HandshakeRefused as exc:
            raise socketio.exceptions.ConnectionRefusedError(exc.code)
        player_id = str(profile.player_id)
        displaced = self.channels.bind(sid, player_id)
        self.handshakes[sid] = (profile, auth)
        if getattr(profile, "is_guest", False):
            self.state.auth_service.guests.mark_connected(player_id)
        cfg = self.state.game_config
        self._budgets[sid] = EventBudget(
            self._clock(),
            cfg["event_budget_per_second"],
            cfg["event_budget_consecutive_intervals"],
        )
        if displaced is not None:
            self._budgets.pop(displaced, None)
            self.handshakes.pop(displaced, None)
            try:
                await self.sio.disconnect(displaced)  # Req 23.7
            except Exception:
                logger.exception("failed to close displaced channel")
        await self._call_hook(self.on_connect, player_id, sid, displaced)

    async def _disconnect(self, sid: str, *args: Any) -> None:
        self._budgets.pop(sid, None)
        self.handshakes.pop(sid, None)
        player_id = self.channels.unbind(sid)
        if player_id is None:  # stale or unknown sid: the live binding is untouched
            return
        auth_service = getattr(self.state, "auth_service", None)
        if auth_service is not None and player_id.startswith("guest-"):
            auth_service.guests.mark_disconnected(player_id)
        jobs = self.jobs
        if jobs is not None:
            forget = getattr(jobs, "forget_channel", None)
            if forget is not None:
                forget(sid)
        await self._call_hook(self.on_disconnect, player_id, sid)

    # ---------------------------------------------------------------- events

    async def _admit(self, sid: str) -> Optional[str]:
        """Common per-event gate. Returns the bound player_id, or None if the
        event must not be processed (unbound or over budget)."""
        player_id = self.channels.player_for(sid)
        if player_id is None:
            return None
        jobs = self.jobs
        if jobs is not None:
            jobs.record_activity(sid)
        budget = self._budgets.get(sid)
        if budget is None:
            return None
        verdict = budget.record(self._clock())
        if verdict.accepted:
            return player_id
        if verdict.send_error:
            await self.sio.emit(
                EVENT_BUDGET_EXCEEDED,
                err(EVENT_BUDGET_EXCEEDED, "Too many events. Slow down."),
                to=sid,
            )
        if verdict.disconnect:
            logger.warning(
                "event budget exceeded in consecutive intervals; disconnecting player=%s room=%s",
                player_id,
                self._room_code_for(player_id),
            )
            await self.sio.disconnect(sid)
        return None

    def _room_code_for(self, player_id: str) -> Optional[str]:
        rs = getattr(self.state, "room_service", None)
        finder = getattr(rs, "room_code_for_player", None) if rs is not None else None
        try:
            return finder(player_id) if finder else None
        except Exception:
            return None

    async def _catch_all(self, event: str, sid: str, *args: Any) -> Any:
        """Events with no registered handler still count against the budget."""
        player_id = await self._admit(sid)
        if player_id is None:
            return None
        return err(ERR_UNKNOWN_EVENT, "Unknown event.")

    def on(self, event: str, model: Optional[type[BaseModel]] = None) -> Callable[[Handler], Handler]:
        """Register ``handler(ctx, payload)`` for ``event``.

        The wrapper applies activity recording, the Event_Budget, binding
        lookup and pydantic validation (``payload`` is the parsed model, or the
        raw data when ``model`` is None). The return value is the ack.
        """

        def decorator(handler: Handler) -> Handler:
            async def wrapper(sid: str, data: Any = None, *rest: Any) -> Any:
                player_id = await self._admit(sid)
                if player_id is None:
                    if self.channels.player_for(sid) is None:
                        return err(ERR_NOT_MEMBER, "Not authenticated.")
                    return None  # dropped by the Event_Budget
                payload = data
                if model is not None:
                    try:
                        payload = model.model_validate(data)
                    except ValidationError:
                        # Never echo the offending value (Req 33.3, 34.9).
                        return err(ERR_INVALID_PAYLOAD, "Malformed request payload.")
                try:
                    return await handler(HandlerContext(sid, player_id), payload)
                except Exception:
                    logger.exception("handler for %s failed", event)
                    return err(ERR_INTERNAL, "Something went wrong.")

            self.sio.on(event, wrapper)
            return handler

        return decorator
