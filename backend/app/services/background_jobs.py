"""Background jobs: closure sweep, disconnect grace, heartbeat, idle rooms,
effect expiry and unpaid-match reprocessing.

Requirements 3.4, 43.7, 43.14, 17.1, 23.1, 23.4, 23.5, 23.6, 23.9, 39.1, 39.4,
39.5, 39.7, 39.9.

Rules
-----
* Nothing here mutates Room state outside the Room worker. Every timer and sweep
  only SUBMITS an event (``ROOM``-scoped handlers registered with
  ``MatchService``), so ordering with keystrokes holds (Req 33.6).
* Clock, sleep and all intervals are injected / read from ``GameConfig`` so tests
  need no real time.

Closure timer approach (timed Matches, Req 43)
-----------------------------------------------
Each timed Match has its own deadline timer (``MatchService``) that queues
``MATCH_DEADLINE``; the periodic sweep below (``closure_sweep_interval_ms``,
default 250 ms) is only the backstop for DEADLINE and ALL_DONE. It reads
``close_reason`` without mutating and submits ``CHECK_CLOSURE`` only for Rooms
that are due; the worker re-checks, so the sweep is idempotent.

Disconnect grace
----------------
``on_disconnect`` / ``on_reconnect`` are called by the Socket.IO layer (11.6),
which also owns binding/unbinding ``Member.sid`` (``on_reconnect`` accepts the
new sid and stores it). A disconnected Member keeps ``sid = None`` and a
``disconnect_grace_deadline``; the Player stays an Active_Player in the Match.
On expiry the normal leave path runs inside the worker: LOBBY/COUNTDOWN removes
the Player, RACING marks DNF (progress kept) and removes the Member (Req 24.5).
At closure the grace timers of the Match's Players are cancelled (Req 23.9); the
Members stay in the Room and a stale expiry is a no-op.
"""

from __future__ import annotations

import asyncio
import inspect
import logging
import time
from typing import Any, Awaitable, Callable, Hashable, Optional

from app.config import GameConfig
from app.domain.match import Match, close_reason
from app.domain.room import Room, RoomState
from app.realtime import broadcast
from app.services.match_service import (
    CHECK_CLOSURE,
    EventContext,
    MatchService,
    RoomEvent,
    RoomNotRegistered,
)
from app.services import power_service
from app.services.room_service import RoomService

logger = logging.getLogger("hextype.jobs")

EXPIRE_EFFECTS = "EXPIRE_EFFECTS"
MEMBER_DISCONNECTED = "MEMBER_DISCONNECTED"
MEMBER_RECONNECTED = "MEMBER_RECONNECTED"
GRACE_EXPIRED = "GRACE_EXPIRED"
IDLE_ROOM_CHECK = "IDLE_ROOM_CHECK"


def _default_epoch_ms(t: float) -> int:
    return int((time.time() + (t - time.monotonic())) * 1000)


class HeartbeatTracker:
    """Last-activity bookkeeping for channels (Req 23.6). Pure, no I/O."""

    def __init__(self, drop_after: float) -> None:
        self.drop_after = drop_after
        self._last: dict[Hashable, float] = {}

    def record(self, key: Hashable, now: float) -> None:
        self._last[key] = now

    def forget(self, key: Hashable) -> None:
        self._last.pop(key, None)

    def silent(self, now: float) -> list[Hashable]:
        return [k for k, t in self._last.items() if now - t >= self.drop_after]

    def __contains__(self, key: Hashable) -> bool:
        return key in self._last


class BackgroundJobs:
    def __init__(
        self,
        match_service: MatchService,
        room_service: RoomService,
        config: GameConfig,
        economy: Any = None,
        *,
        on_drop: Optional[Callable[[Hashable], Any]] = None,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], Awaitable[Any]] = asyncio.sleep,
        to_epoch_ms: Callable[[float], int] = _default_epoch_ms,
    ) -> None:
        self._ms = match_service
        self._rs = room_service
        self._config = config
        self._economy = economy
        self._on_drop = on_drop
        self._clock = clock
        self._sleep = sleep
        self._to_ms = to_epoch_ms
        self.heartbeat = HeartbeatTracker(config["heartbeat_drop_seconds"])
        self._grace: dict[tuple[str, str], "asyncio.Task[None]"] = {}
        self._idle_since: dict[str, float] = {}
        self._tasks: list["asyncio.Task[None]"] = []
        self._started = False

        match_service.register_handler(EXPIRE_EFFECTS, self._h_expire_effects)
        match_service.register_handler(MEMBER_DISCONNECTED, self._h_disconnected)
        match_service.register_handler(MEMBER_RECONNECTED, self._h_reconnected)
        match_service.register_handler(GRACE_EXPIRED, self._h_grace_expired)
        match_service.register_handler(IDLE_ROOM_CHECK, self._h_idle_check)
        match_service.add_closure_listener(self._on_match_closed)
        add_lobby = getattr(room_service, "add_lobby_listener", None)
        if add_lobby is not None:
            add_lobby(self._on_returned_to_lobby)

    # ------------------------------------------------------------ lifecycle

    def start(self) -> None:
        """Create all periodic tasks (call from a running loop). Idempotent.

        Req 39.1: nothing is restored; Rooms/Matches start empty. Unpaid-match
        reprocessing runs immediately inside its task, then every interval.
        """
        if self._started:
            return
        self._started = True
        c = self._config
        loop = asyncio.get_running_loop()
        specs: list[tuple[str, float, Callable[[], Awaitable[None]], bool]] = [
            ("closure", c["closure_sweep_interval_ms"] / 1000, self.closure_sweep, False),
            ("effects", c["effect_sweep_interval_ms"] / 1000, self.effect_sweep, False),
            ("heartbeat", c["heartbeat_sweep_interval_ms"] / 1000, self.heartbeat_sweep, False),
            ("idle", c["idle_room_sweep_interval_seconds"], self.idle_room_sweep, False),
        ]
        if getattr(self._economy, "guests", None) is not None:
            specs.append(("guests", 60.0, self.guest_sweep, False))
        if self._economy is not None:
            specs.append(
                ("unpaid", c["unpaid_reprocessing_interval_seconds"], self.reprocess_unpaid_once, True)
            )
        for name, interval, fn, immediate in specs:
            self._tasks.append(
                loop.create_task(self._periodic(name, interval, fn, immediate), name=f"job-{name}")
            )

    async def stop(self) -> None:
        """Cancel every periodic task and grace timer and wait for them."""
        tasks = self._tasks + list(self._grace.values())
        self._tasks = []
        self._grace.clear()
        self._started = False
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    async def _periodic(
        self, name: str, interval: float, fn: Callable[[], Awaitable[None]], immediate: bool
    ) -> None:
        first = immediate
        while True:
            if not first:
                await self._sleep(interval)
            first = False
            try:
                await fn()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("background job %s failed", name)

    # ---------------------------------------------------------- closure sweep

    async def closure_sweep(self) -> None:
        """Submit CHECK_CLOSURE for RACING Rooms whose deadline passed (Req 9.5-9.7)."""
        now = self._clock()
        for code, room in list(self._rs.registry.rooms.items()):
            match = room.current_match
            if room.state is not RoomState.RACING or match is None:
                continue
            if close_reason(match, now) is None:
                continue
            await self._submit_quiet(code, CHECK_CLOSURE)

    # ----------------------------------------------------------- effect sweep

    async def effect_sweep(self) -> None:
        """Submit EXPIRE_EFFECTS for RACING Rooms holding an expired Effect (Req 17.1)."""
        now = self._clock()
        for code, room in list(self._rs.registry.rooms.items()):
            match = room.current_match
            if room.state is not RoomState.RACING or match is None:
                continue
            if any(
                e.expiry <= now for p in match.players.values() for e in p.active_effects
            ) or any(
                p.ward is not None and p.ward.expiry <= now for p in match.players.values()
            ):
                await self._submit_quiet(code, EXPIRE_EFFECTS)

    async def _h_expire_effects(self, ctx: EventContext, event: RoomEvent) -> int:
        ended_wards = power_service.expire_due_wards(ctx.room, ctx.now)
        removed = power_service.expire_due_effects(ctx.room, ctx.now)
        for e in removed:
            await ctx.service._emit(
                ctx.room.room_code, "effect_expired",
                {**broadcast.effect_event_view(e, self._to_ms), "reason": "expired"},
            )
        for w in ended_wards:  # Req 45.33: natural expiry, told to the warded Player
            await ctx.service._emit(
                ctx.room.room_code, "ward_ended", broadcast.ward_ended_view(w, "expired"),
                [w.caster_id],
            )
        return len(removed) + len(ended_wards)

    # ------------------------------------------------------- disconnect grace

    async def on_disconnect(self, room_code: str, player_id: str) -> bool:
        """The Player's channel dropped (Req 23.1, 23.8). True if grace started."""
        try:
            await self._rs.on_channel_lost_during_countdown(room_code, player_id)
            return bool(await self._ms.submit(room_code, MEMBER_DISCONNECTED, player_id))
        except RoomNotRegistered:
            return False

    async def on_reconnect(self, room_code: str, player_id: str, sid: Optional[str] = None) -> bool:
        """The Player is back within grace (Req 24.1). True if a grace period was cancelled."""
        try:
            return bool(await self._ms.submit(room_code, MEMBER_RECONNECTED, (player_id, sid)))
        except RoomNotRegistered:
            return False

    def is_in_grace(self, room_code: str, player_id: str) -> bool:
        return (room_code, player_id) in self._grace

    def _schedule_grace(self, room_code: str, player_id: str, deadline: float, delay: float) -> None:
        key = (room_code, player_id)
        self._cancel_grace(room_code, player_id)

        async def run() -> None:
            await self._sleep(delay)
            try:
                await self._ms.submit(room_code, GRACE_EXPIRED, (player_id, deadline))
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # room gone etc.
                logger.debug("grace expiry for %s dropped: %s", room_code, type(exc).__name__)

        task = asyncio.get_running_loop().create_task(run())
        self._grace[key] = task

        def _done(t: "asyncio.Task[None]") -> None:
            if self._grace.get(key) is t:
                del self._grace[key]

        task.add_done_callback(_done)

    def _cancel_grace(self, room_code: str, player_id: str) -> None:
        task = self._grace.pop((room_code, player_id), None)
        if task is not None:
            task.cancel()

    async def _h_disconnected(self, ctx: EventContext, event: RoomEvent) -> bool:
        room, pid = ctx.room, event.payload
        member = room.members.get(pid)
        if member is None or member.disconnect_grace_deadline is not None:
            return False
        # Req 43.11: 20 s while RACING, 30 s in LOBBY.
        grace = self._config[
            "racing_disconnect_grace_seconds"
            if room.state is RoomState.RACING
            else "disconnect_grace_seconds"
        ]
        member.sid = None
        member.disconnect_grace_deadline = ctx.now + grace
        self._schedule_grace(room.room_code, pid, member.disconnect_grace_deadline, grace)
        await ctx.service._emit(room.room_code, "player_disconnected", broadcast.player_connection_view(pid))
        await ctx.service._emit(room.room_code, "room_state", broadcast.room_state_view(room))
        return True

    async def _h_reconnected(self, ctx: EventContext, event: RoomEvent) -> bool:
        room = ctx.room
        pid, sid = event.payload
        member = room.members.get(pid)
        if member is None:
            return False
        if sid is not None:
            member.sid = sid
        if member.disconnect_grace_deadline is None:
            return False
        member.disconnect_grace_deadline = None
        self._cancel_grace(room.room_code, pid)
        await ctx.service._emit(room.room_code, "player_reconnected", broadcast.player_connection_view(pid))
        await ctx.service._emit(room.room_code, "room_state", broadcast.room_state_view(room))
        return True

    async def _h_grace_expired(self, ctx: EventContext, event: RoomEvent) -> bool:
        room = ctx.room
        pid, deadline = event.payload
        member = room.members.get(pid)
        if (
            member is None
            or member.sid is not None
            or member.disconnect_grace_deadline != deadline
            or room.state is RoomState.FINISHED  # closed Match: already DNF (Req 23.9)
        ):
            return False
        if ctx.now < deadline:  # woke early: wait the remainder
            self._schedule_grace(room.room_code, pid, deadline, deadline - ctx.now)
            return False
        member.disconnect_grace_deadline = None
        self._grace.pop((room.room_code, pid), None)
        # LOBBY/COUNTDOWN: removed (Req 23.4). RACING: DNF with progress kept (Req 23.5).
        # The worker runs the closure check after this event.
        await self._rs.handle_leave(ctx, pid)
        return True

    async def _on_match_closed(self, room: Room, match: Match) -> None:
        """Closure listener (in the worker): cancel grace timers of this Match (Req 23.9)."""
        for pid in match.players:
            if (room.room_code, pid) in self._grace:
                self._cancel_grace(room.room_code, pid)
                m = room.members.get(pid)
                if m is not None:
                    m.disconnect_grace_deadline = None

    async def _on_returned_to_lobby(self, room: Room, now: float) -> None:
        """Lobby listener (in the worker): a Member still disconnected gets a FRESH
        Disconnect_Grace_Period (Req 23.4). Closure cancelled the old timer (23.9);
        without this the Member would block every future Countdown."""
        grace = self._config["disconnect_grace_seconds"]
        for pid, member in room.members.items():
            if member.sid is not None:
                continue
            member.disconnect_grace_deadline = now + grace
            self._schedule_grace(room.room_code, pid, member.disconnect_grace_deadline, grace)
    # -------------------------------------------------------------- heartbeat

    def record_activity(self, key: Hashable, now: Optional[float] = None) -> None:
        self.heartbeat.record(key, self._clock() if now is None else now)

    def forget_channel(self, key: Hashable) -> None:
        self.heartbeat.forget(key)

    async def guest_sweep(self) -> None:
        """Drop in-memory guests idle for 30 minutes after their last disconnect/request."""
        self._economy.guests.sweep()

    async def heartbeat_sweep(self) -> list[Hashable]:
        """Report channels silent for the drop interval to ``on_drop`` (Req 23.6)."""
        dropped = self.heartbeat.silent(self._clock())
        for key in dropped:
            self.heartbeat.forget(key)
            if self._on_drop is None:
                continue
            try:
                res = self._on_drop(key)
                if inspect.isawaitable(res):
                    await res
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("on_drop callback failed")
        return dropped

    # --------------------------------------------------------------- idle rooms

    async def idle_room_sweep(self) -> None:
        """Delete Rooms with no connected member for ``idle_room_minutes`` (Req 3.4)."""
        now = self._clock()
        limit = self._config["idle_room_minutes"] * 60
        rooms = self._rs.registry.rooms
        for code in [c for c in self._idle_since if c not in rooms]:
            del self._idle_since[code]
        for code, room in list(rooms.items()):
            if any(m.sid is not None for m in room.members.values()):
                self._idle_since.pop(code, None)
                continue
            since = self._idle_since.setdefault(code, now)
            if now - since >= limit:
                await self._submit_quiet(code, IDLE_ROOM_CHECK)

    async def _h_idle_check(self, ctx: EventContext, event: RoomEvent) -> bool:
        room = ctx.room
        code = room.room_code
        since = self._idle_since.get(code)
        limit = self._config["idle_room_minutes"] * 60
        if (
            since is None
            or ctx.now - since < limit
            or any(m.sid is not None for m in room.members.values())
        ):
            return False
        for pid in list(room.members):
            self._cancel_grace(code, pid)
        self._idle_since.pop(code, None)
        self._rs.discard_room(code)
        logger.info("idle room %s deleted", code)
        return True

    # ------------------------------------------------------ unpaid reprocessing

    async def reprocess_unpaid_once(self) -> None:
        """Retry unpersisted results, then reprocess UNPAID Matches (Req 39.4-39.9)."""
        if self._economy is None:
            return
        retried = await self._economy.retry_unpersisted()
        report = await self._economy.reprocess_unpaid()
        logger.info(
            "unpaid reprocessing: ran=%s paid=%d failed=%d persisted_retries=%d",
            report.ran, len(report.paid), len(report.failed), len(retried),
        )

    # ------------------------------------------------------------------- misc

    async def _submit_quiet(self, room_code: str, kind: str, payload: Any = None) -> Any:
        try:
            return await self._ms.submit(room_code, kind, payload)
        except asyncio.CancelledError:
            raise
        except RoomNotRegistered:
            return None
        except Exception:
            logger.exception("job event %s for room %s failed", kind, room_code)
            return None
