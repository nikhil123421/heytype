"""Socket.IO match handlers: ``keystroke`` and ``resync`` (task 11.3).

Requirements 9.1, 9.2, 9.7, 12.3, 36.10-36.12, 36.16, 40.5.

Thin adapters only. The acting Player always comes from the channel binding.

* ``keystroke``: validated with ``KeystrokePayload`` (extra client fields are
  ignored, Req 12.8), submitted into the Room worker through
  ``MatchService.submit_keystroke`` and the pipeline's ack or rejection payload
  is returned as the Socket.IO ack. A Player in no Room gets a NOT_MEMBER
  rejection shaped like the pipeline's. After an acknowledged keystroke the
  Room's ``ProgressBroadcaster`` is notified (at most one ``progress_update``
  per 100 ms, Req 12.3).
* ``resync``: limited to 1 request per second per Player (Req 40.5, excess
  -> ``rate_limited`` error); runs inside the Room worker as a ``RESYNC``
  event and answers with the authoritative Typed_Buffer (placeholders encoded
  without a character), the last Consumed_Sequence_Number and the
  Armed_Character (Req 36.16), plus the public snapshot.

Server-pushed events
--------------------
``player_finished``, ``winner_declared`` and ``match_results`` are emitted by
``MatchService`` through its notifier (names and payloads already follow the
design), and ``progress_update`` is emitted here through the same notifier.
Task 12.3 must therefore build ONE socket notifier
``async (room_code, event_name, payload, recipients=None)`` that emits to the
Socket.IO room named ``room_code`` (or to each recipient's sid when
``recipients`` is given), pass it to ``MatchService`` and to
``MatchHandlerDeps.notifier``, and call
``register_match_handlers(realtime, deps)``.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Optional

from app.config import GameConfig
from app.domain.errors import RejectionReason
from app.domain.rate_limit import FixedWindowCounterState, try_increment
from app.domain.room import RoomRegistry
from app.domain.typing_engine import KeystrokeRejection
from app.realtime import broadcast
from app.realtime.broadcast import ProgressBroadcaster
from app.realtime.server import HandlerContext, RealtimeServer, err, ok
from app.schemas.match_schemas import ResyncPayload
from app.schemas.socketio_schemas import KeystrokePayload
from app.services.match_service import (
    EventContext,
    KeystrokeRequest,
    MatchService,
    Notifier,
    RoomEvent,
    RoomNotRegistered,
    RoomWorkerStopped,
)

logger = logging.getLogger("hextype.handlers.match")

RESYNC = "RESYNC"
ERR_RATE_LIMITED = "rate_limited"
RESYNC_WINDOW_SECONDS = 1.0


def _default_epoch_ms(t: float) -> int:
    return int((time.time() + (t - time.monotonic())) * 1000)


@dataclass
class MatchHandlerDeps:
    match_service: MatchService
    registry: RoomRegistry
    notifier: Notifier
    config: GameConfig
    clock: Callable[[], float] = time.monotonic
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep
    to_epoch_ms: Callable[[float], int] = _default_epoch_ms


@dataclass
class MatchHandlers:
    deps: MatchHandlerDeps
    _broadcasters: dict[str, ProgressBroadcaster] = field(default_factory=dict)
    _resync: dict[str, FixedWindowCounterState] = field(default_factory=dict)

    # ------------------------------------------------------------ progress

    def _broadcaster(self, room_code: str) -> ProgressBroadcaster:
        b = self._broadcasters.get(room_code)
        if b is None:
            b = ProgressBroadcaster(
                lambda: self._send_progress(room_code),
                clock=self.deps.clock,
                sleep=self.deps.sleep,
            )
            self._broadcasters[room_code] = b
        return b

    async def _send_progress(self, room_code: str) -> None:
        room = self.deps.registry.rooms.get(room_code)
        match = room.current_match if room is not None else None
        if room is None or match is None or not match.players:
            return
        payload = broadcast.progress_update_view(match, self.deps.clock(), room)
        try:
            await self.deps.notifier(room_code, "progress_update", payload, None)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("progress_update notifier failed")

    def _prune(self) -> None:
        """Drop broadcasters of Rooms that no longer exist."""
        gone = [c for c in self._broadcasters if c not in self.deps.registry.rooms]
        for code in gone:
            b = self._broadcasters.pop(code)
            task = getattr(b, "_task", None)
            if task is not None and not task.done():
                task.cancel()

    def notify_progress(self, room_code: str) -> None:
        """Schedule a (throttled) ``progress_update`` after a change not made by a channel
        (a bot keystroke)."""
        self._prune()
        self._broadcaster(room_code).notify_change()

    async def close_room(self, room_code: str) -> None:
        b = self._broadcasters.pop(room_code, None)
        if b is not None:
            await b.close()

    async def close(self) -> None:
        for code in list(self._broadcasters):
            await self.close_room(code)

    def evict_expired_limits(self) -> int:
        now = self.deps.clock()
        stale = [
            k for k, s in self._resync.items() if now >= s.window_start + RESYNC_WINDOW_SECONDS
        ]
        for k in stale:
            del self._resync[k]
        return len(stale)

    # ------------------------------------------------------------ keystroke

    async def keystroke(self, ctx: HandlerContext, p: KeystrokePayload) -> dict[str, Any]:
        player_id = ctx.player_id
        code = self.deps.registry.room_code_of(player_id)
        if code is None:
            return self._not_member(p)
        try:
            payload = await self.deps.match_service.submit_keystroke(
                code,
                KeystrokeRequest(player_id, p.match_id, p.event_id, p.sequence_number, p.key),
            )
        except (RoomNotRegistered, RoomWorkerStopped):
            return self._not_member(p)
        if "outcome" in payload:  # acknowledged (not a rejection)
            self._prune()
            self._broadcaster(code).notify_change()
        return payload

    @staticmethod
    def _not_member(p: KeystrokePayload) -> dict[str, Any]:
        return KeystrokeRejection(
            p.event_id, p.sequence_number, RejectionReason.NOT_MEMBER, 0
        ).to_payload()

    # --------------------------------------------------------------- resync

    async def resync(self, ctx: HandlerContext, p: ResyncPayload) -> dict[str, Any]:
        now = self.deps.clock()
        limit = self.deps.config["resync_limit_per_second"]
        state = self._resync.get(ctx.player_id) or FixedWindowCounterState(now)
        accepted, state = try_increment(state, now, RESYNC_WINDOW_SECONDS, limit)
        self._resync[ctx.player_id] = state
        if not accepted:
            return err(ERR_RATE_LIMITED, "Too many resync requests.")
        code = self.deps.registry.room_code_of(ctx.player_id)
        if code is None:
            return err("not_member", "Not a member of a room.")
        try:
            return await self.deps.match_service.submit(code, RESYNC, (ctx.player_id, p.match_id))
        except (RoomNotRegistered, RoomWorkerStopped):
            return err("not_member", "Not a member of a room.")

    async def _h_resync(self, ctx: EventContext, event: RoomEvent) -> dict[str, Any]:
        """Runs inside the Room worker (ordered with keystrokes)."""
        player_id, match_id = event.payload
        room = ctx.room
        cls = room.classify_match_id(match_id)
        if cls == "UNKNOWN":
            return err("wrong_match", "Unknown match.")
        if cls == "CLOSED":
            return err("match_closed", "Match is closed.")
        match = room.current_match
        if match is None or player_id not in match.players:
            return err("not_member", "Not a member of this match.")
        snap = broadcast.match_state_for_recipient(
            room, match, player_id, ctx.now, self.deps.to_epoch_ms
        )
        you = snap["you"]
        return ok(
            match_id=snap["match_id"],
            room_state=snap["room_state"],
            match_state=snap["match_state"],
            typed_buffer=you["typed_buffer"],
            correct_prefix_len=you["correct_prefix_len"],
            last_consumed_sequence=you["last_consumed_sequence"],
            armed_character=you["armed_character"],
            passage_text=snap["passage_text"],
            start_time=snap["start_time"],
            deadline_time=snap["deadline_time"],
            match_duration_seconds=snap["match_duration_seconds"],
            players=snap["players"],
            effects=snap["effects"],
            shifted_positions=snap["shifted_positions"],
            ward=snap["ward"],
            loadout_snapshot=snap["loadout_snapshot"],
        )


def register_match_handlers(realtime: RealtimeServer, deps: MatchHandlerDeps) -> MatchHandlers:
    """Register ``keystroke`` and ``resync``; returns the handler object whose
    ``close_room`` / ``close`` clean up progress broadcasters."""
    h = MatchHandlers(deps)
    deps.match_service.register_handler(RESYNC, h._h_resync)
    realtime.on("keystroke", KeystrokePayload)(h.keystroke)
    realtime.on("resync", ResyncPayload)(h.resync)
    return h
