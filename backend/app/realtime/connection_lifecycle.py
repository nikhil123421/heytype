"""Disconnect, reconnect, removal and restart behavior (task 11.6).

Requirements 7.5, 17.6, 17.7, 23.1-23.3, 23.6, 23.8, 24.1-24.8, 39.2, 39.3.

``ConnectionLifecycle`` supplies the hooks ``RealtimeServer`` calls
(``on_connect`` / ``on_disconnect``), the heartbeat callback for
``BackgroundJobs`` (``on_drop``) and ``username_for`` for the room handlers.
It holds no game state of its own beyond a Username cache and a small
"was removed" memory; all Room changes go through ``BackgroundJobs`` or the
Room worker.

Server -> client events chosen here
-----------------------------------
``reconnected_state`` (to the new sid only)
    ``room_state_view(room)`` fields (``room_code``, ``room_state``, ``members``,
    ``current_match_id``) plus:

    * ``match``: ``None`` or ``broadcast.match_state_for_recipient`` (Passage,
      Start_Time, every Player's Progress, ``you`` = ONLY the recipient's own
      buffer with placeholders marked, ``last_consumed_sequence``,
      ``armed_character``) with ``effects`` carrying ``remaining_seconds`` (17.7).
    * ``results``: ``None`` or the ``match_results`` payload when the Room is
      FINISHED (24.4).

    After a Countdown cancelled by this Player's disconnect the Room is LOBBY,
    ``match`` is ``None`` and the Player is not Ready (24.3).
``removed_from_room``
    ``{room_code, message, coin_balance, inventory}``: the grace period elapsed
    and the Player was removed (24.5). Coins and Inventory are kept.
``room_lost``
    ``{room_code, coin_balance, inventory}``: the client reported a Room the
    server does not hold, for example after a restart (24.8, 39.2). In-flight
    Matches pay no rewards and refund no charges (39.3): nothing is persisted
    for them, so there is nothing to undo here.

Rejoin report
-------------
The client adds its last ``room_code`` (and optionally ``match_id``) to the
Socket.IO handshake ``auth`` payload next to the token (never in the URL).
Only the Room_Code is used; the authoritative state comes from the server.

Token bucket: reconnect never touches ``MatchPlayerState.rate_bucket`` (24.6,
37.1); the snapshot handler only reads state.
"""

from __future__ import annotations

import inspect
import logging
import time
from dataclasses import dataclass
from typing import Any, Callable, Hashable, Mapping, Optional

from app.domain import ids
from app.domain.room import RoomState
from app.realtime import broadcast
from app.realtime.server import RealtimeServer
from app.services.match_service import (
    EventContext,
    MatchService,
    RoomEvent,
    RoomNotRegistered,
    RoomWorkerStopped,
    rank_match,
    results_payload,
)

logger = logging.getLogger("hextype.lifecycle")

RECONNECT_SNAPSHOT = "RECONNECT_SNAPSHOT"
EVENT_RECONNECTED_STATE = "reconnected_state"
EVENT_REMOVED = "removed_from_room"
EVENT_ROOM_LOST = "room_lost"

MAX_REMEMBERED_REMOVALS = 10_000
MAX_REPORTED_CODE_LEN = 16
REMOVED_MESSAGE = "You were removed from the room because you were disconnected too long."


@dataclass
class LifecycleDeps:
    room_service: Any
    match_service: MatchService
    # BackgroundJobs. May be set later (``lifecycle.jobs = jobs``) because the
    # jobs object needs ``lifecycle.on_drop`` at construction time.
    jobs: Any = None
    to_epoch_ms: Optional[Callable[[float], int]] = None
    # MatchmakingService (Req 42). Optional so private-room-only setups still work.
    matchmaking: Any = None


async def _maybe_await(value: Any) -> Any:
    return await value if inspect.isawaitable(value) else value


class ConnectionLifecycle:
    def __init__(self, realtime: RealtimeServer, deps: LifecycleDeps) -> None:
        self.realtime = realtime
        self.sio = realtime.sio
        self.deps = deps
        self.jobs = deps.jobs
        self._rs = deps.room_service
        self._ms = deps.match_service
        self._to_ms = deps.to_epoch_ms or _default_epoch_ms
        self._usernames: dict[str, str] = {}
        # player_id -> room_code of Players dropped while members (for 24.5).
        self._dropped_from: dict[str, str] = {}
        self._ms.register_handler(RECONNECT_SNAPSHOT, self._h_snapshot)

    # ------------------------------------------------------------- wiring

    def install(self) -> None:
        """Attach the hooks to the RealtimeServer."""
        self.realtime.on_connect = self.on_connect
        self.realtime.on_disconnect = self.on_disconnect

    @property
    def _jobs(self) -> Any:
        return self.jobs if self.jobs is not None else self.realtime.jobs

    def username_for(self, player_id: str) -> str:
        """Username captured at connect (for ``RoomHandlerDeps.username_for``)."""
        try:
            return self._usernames[player_id]
        except KeyError:
            raise LookupError("player is not connected") from None

    def update_username(self, player_id: str, username: str) -> None:
        """Update cached username for a live socket so new rooms reflect renames."""
        if player_id in self._usernames:
            self._usernames[player_id] = username

    # ----------------------------------------------------------- disconnect

    async def on_disconnect(self, player_id: str, sid: str) -> None:
        """The Player's CURRENT channel closed (stale sids never reach here)."""
        self._usernames.pop(player_id, None)
        mm = self.deps.matchmaking
        if mm is not None:
            try:
                await mm.remove_on_disconnect(player_id)  # Req 42.9: no grace period
            except Exception:
                logger.exception("failed to remove queue entry on disconnect")
        code = self._rs.registry.room_code_of(player_id)
        if code is None:
            return
        try:
            await _maybe_await(self.sio.leave_room(sid, code))
        except Exception:
            logger.debug("leave_room on disconnect failed", exc_info=True)
        room = self._rs.registry.rooms.get(code)
        if room is not None and getattr(room, "match_found_pending", False):
            # Req 42.14: a disconnect during the Match_Found_Delay is leaving, with no
            # grace period. leave_room deletes the Room and re-queues the other Player
            # (on_channel_lost_during_countdown would return False here, which means
            # "no Countdown cancelled", not "nothing happened").
            try:
                await self._rs.leave_room(player_id)
            except Exception:
                logger.exception("failed to abort matchmade room on disconnect")
            return
        self._remember_dropped(player_id, code)
        jobs = self._jobs
        if jobs is not None:
            # Marks disconnected, notifies the others, starts the grace period;
            # a Countdown is cancelled and the Room returns to LOBBY (7.5, 23.8).
            await jobs.on_disconnect(code, player_id)

    async def on_drop(self, key: Hashable) -> None:
        """Heartbeat callback (Req 23.6): close the silent channel; the normal
        disconnect path then runs."""
        try:
            await _maybe_await(self.sio.disconnect(key))
        except Exception:
            logger.exception("failed to drop silent channel")

    def _remember_dropped(self, player_id: str, code: str) -> None:
        self._dropped_from.pop(player_id, None)
        self._dropped_from[player_id] = code
        while len(self._dropped_from) > MAX_REMEMBERED_REMOVALS:
            self._dropped_from.pop(next(iter(self._dropped_from)))

    # -------------------------------------------------------------- connect

    async def on_connect(self, player_id: str, sid: str, displaced: Optional[str]) -> None:
        profile, auth = self.realtime.handshakes.get(sid, (None, None))
        if profile is not None:
            self._usernames[player_id] = profile.username
        jobs = self._jobs
        if jobs is not None:
            jobs.record_activity(sid)  # start heartbeat tracking (23.6)

        await self._emit_not_searching(player_id, sid)  # Req 42.21
        code = self._rs.registry.room_code_of(player_id)
        if code is not None:
            self._dropped_from.pop(player_id, None)
            await self._reconnect(player_id, sid, displaced, code)
            return

        remembered = self._dropped_from.pop(player_id, None)
        reported = self._reported_room_code(auth)
        balances = {
            "coin_balance": getattr(profile, "coin_balance", None),
            "inventory": dict(getattr(profile, "inventory", None) or {}),
        }
        if remembered is not None or (reported is not None and reported in self._rs.registry.rooms):
            await self.sio.emit(
                EVENT_REMOVED,
                {"room_code": remembered or reported, "message": REMOVED_MESSAGE, **balances},
                to=sid,
            )  # 24.5
        elif reported is not None:
            await self.sio.emit(
                EVENT_ROOM_LOST, {"room_code": reported, **balances}, to=sid
            )  # 24.8, 39.2

    async def _emit_not_searching(self, player_id: str, sid: str) -> None:
        """Tell a fresh channel it is not searching (after a restart or reconnect the
        queue entry is gone), unless the Player really holds a Queue_Entry."""
        mm = self.deps.matchmaking
        if mm is not None and mm.is_searching(player_id):
            return
        await self.sio.emit(
            "match_search_status",
            {
                "status": "IDLE",
                "searching_since_ms": None,
                "server_time_ms": self._to_ms(time.monotonic()),
                "reason": "not_searching",
            },
            to=sid,
        )

    @staticmethod
    def _reported_room_code(auth: Any) -> Optional[str]:
        if not isinstance(auth, Mapping):
            return None
        raw = auth.get("room_code")
        if not isinstance(raw, str) or not raw or len(raw) > MAX_REPORTED_CODE_LEN:
            return None
        return ids.normalize_room_code(raw)

    async def _reconnect(
        self, player_id: str, sid: str, displaced: Optional[str], code: str
    ) -> None:
        if displaced is not None:
            try:
                await _maybe_await(self.sio.leave_room(displaced, code))
            except Exception:
                logger.debug("leave_room for displaced sid failed", exc_info=True)
        await _maybe_await(self.sio.enter_room(sid, code))  # before broadcasts (24.1)
        jobs = self._jobs
        if jobs is not None:
            await jobs.on_reconnect(code, player_id, sid)  # cancels grace, stores sid
        try:
            snapshot = await self._ms.submit(code, RECONNECT_SNAPSHOT, player_id)
        except (RoomNotRegistered, RoomWorkerStopped):
            return
        await self.sio.emit(EVENT_RECONNECTED_STATE, snapshot, to=sid)

    # ------------------------------------------------------ worker handler

    async def _h_snapshot(self, ctx: EventContext, event: RoomEvent) -> dict[str, Any]:
        """Build the snapshot inside the Room worker (consistent with keystrokes).
        Read-only: never mutates buffers, sequences or token buckets (24.6)."""
        player_id = event.payload
        room = ctx.room
        out: dict[str, Any] = {**broadcast.room_state_view(room), "match": None, "results": None}
        match = room.current_match
        if match is None or player_id not in match.players:
            return out
        # effects (with remaining_seconds, 17.7), shifted_positions, ward and loadout_snapshot
        # are part of the per-recipient snapshot (Req 45.32).
        out["match"] = broadcast.match_state_for_recipient(
            room, match, player_id, ctx.now, self._to_ms
        )
        if room.state is RoomState.FINISHED:  # 24.4
            ranked = rank_match(match)
            out["results"] = results_payload(match, ranked, ctx.runtime.last_accept_elapsed)
        return out


def _default_epoch_ms(t: float) -> int:
    import time

    return int((time.time() + (t - time.monotonic())) * 1000)
