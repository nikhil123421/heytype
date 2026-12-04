"""Room service: create/join/leave/ready/rematch, countdown and results timers.

Requirements 3.1-3.3, 4.1, 4.7, 5.2, 6.1-6.5, 7.1, 7.3-7.6, 17.9, 28.12, 40.4.

Every state change of an EXISTING Room runs inside that Room's worker (handlers
registered with ``MatchService``), so it is ordered with keystrokes (Req 33.6).
Timers are plain asyncio tasks that only ``submit`` an event to the worker; a
stale timer event is recognised by its Match_Id and ignored.

Errors are raised as ``RoomError`` subclasses (stable ``code``): room_not_found,
room_full, match_in_progress, already_in_room (``room_code`` attribute),
not_a_member, invalid_room_state, rate_limited.

Notes
-----
* Handlers run inside the worker, so they cannot call ``MatchService.begin_racing``
  (it submits and would deadlock). ``COUNTDOWN_END`` performs the same two steps
  directly: ``Room.begin_racing`` and ``prepare_racing`` (sequences to 0, buckets full).
* Room deletion (last member leaves) stops the worker from a background task, never
  from inside the worker itself. ``drain`` awaits those tasks; ``shutdown`` cancels timers.
"""

from __future__ import annotations

import asyncio
import logging
import random
import time
from typing import Any, Awaitable, Callable, Mapping, Optional, Sequence

from app.config import OFFENSIVE_POWERS, POWERS, GameConfig
from app.domain.ai import bot_username, is_bot_id, make_bot_id
from app.domain.match import Match, active_player_ids
from app.domain.rate_limit import FixedWindowCounterState, try_increment
from app.domain.room import (
    AlreadySearching,
    InvalidRoomState,
    LoadoutInvalid,
    NotAMember,
    NotInLobby,
    Room,
    RoomError,
    RoomNotFound,
    RoomRegistry,
    RoomState,
    validate_loadout,
    validate_room_code,
)
from app.realtime import broadcast
from app.services import power_service
from app.services.match_service import (
    EventContext,
    MatchService,
    Notifier,
    RoomEvent,
    RoomNotRegistered,
    null_notifier,
    prepare_racing,
)

logger = logging.getLogger("hextype.room")

ROOM_JOIN = "ROOM_JOIN"
ROOM_LEAVE = "ROOM_LEAVE"
ROOM_TOGGLE_READY = "ROOM_TOGGLE_READY"
ROOM_REMATCH = "ROOM_REMATCH"
ROOM_SET_LOADOUT = "ROOM_SET_LOADOUT"
ROOM_CHANNEL_LOST = "ROOM_CHANNEL_LOST"
COUNTDOWN_END = "COUNTDOWN_END"
MATCH_FOUND_END = "MATCH_FOUND_END"
RESULTS_TIMEOUT = "RESULTS_TIMEOUT"
AI_START = "AI_START"

DEFAULT_PASSAGES: list[tuple[str, str]] = [
    ("default-1", "The quick brown fox jumps over the lazy dog."),
    ("default-2", "Pack my box with five dozen liquor jugs."),
]


class RateLimited(RoomError):
    code = "rate_limited"
    message = "rate limited"


def _default_epoch_ms(t: float) -> int:
    return int((time.time() + (t - time.monotonic())) * 1000)


class RoomService:
    def __init__(
        self,
        match_service: MatchService,
        config: GameConfig,
        notifier: Notifier = null_notifier,
        *,
        registry: Optional[RoomRegistry] = None,
        passages: Callable[[], Sequence[tuple[str, str]]] = lambda: DEFAULT_PASSAGES,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], Awaitable[Any]] = asyncio.sleep,
        to_epoch_ms: Callable[[float], int] = _default_epoch_ms,
        rng: Optional[random.Random] = None,
        countdown_seconds: float = 3.0,
        new_match_id: Optional[Callable[[], str]] = None,
        inventory_lookup: Optional[Callable[[str], Awaitable[Mapping[str, int]]]] = None,
    ) -> None:
        # ``inventory_lookup(player_id)`` returns the owned charges per Power; without it
        # every Player is treated as owning nothing (Loadout stays empty).
        self._inventory_lookup = inventory_lookup
        self._ms = match_service
        self._config = config
        self._notify = notifier
        self.registry = registry or RoomRegistry()
        self._passages = passages
        self._clock = clock
        self._sleep = sleep
        self._to_ms = to_epoch_ms
        self._rng = rng or random.Random()
        self._countdown_seconds = countdown_seconds
        self._new_match_id = new_match_id
        self._join_by_player: dict[str, FixedWindowCounterState] = {}
        self._join_by_address: dict[str, FixedWindowCounterState] = {}
        self._timers: dict[tuple[str, str], "asyncio.Task[None]"] = {}
        self._background: set["asyncio.Task[Any]"] = set()
        self._lobby_listeners: list[Callable[[Room, float], Awaitable[None]]] = []
        # Matchmaking hooks (set by MatchmakingService; avoids a circular dependency).
        self._is_searching: Callable[[str], bool] = lambda _pid: False
        self._on_match_found_aborted: Optional[Callable[[str, str], Awaitable[None]]] = None
        self._on_match_found_elapsed: Optional[Callable[[str], None]] = None

        match_service.register_handler(ROOM_JOIN, self._h_join)
        match_service.register_handler(ROOM_LEAVE, self._h_leave)
        match_service.register_handler(ROOM_TOGGLE_READY, self._h_toggle_ready)
        match_service.register_handler(ROOM_REMATCH, self._h_rematch)
        match_service.register_handler(ROOM_SET_LOADOUT, self._h_set_loadout)
        match_service.register_handler(ROOM_CHANNEL_LOST, self._h_channel_lost)
        match_service.register_handler(COUNTDOWN_END, self._h_countdown_end)
        match_service.register_handler(MATCH_FOUND_END, self._h_match_found_end)
        match_service.register_handler(RESULTS_TIMEOUT, self._h_results_timeout)
        match_service.register_handler(AI_START, self._h_ai_start)
        match_service.add_closure_listener(self._on_match_closed)

    def set_matchmaking_hooks(
        self,
        *,
        is_searching: Callable[[str], bool],
        on_aborted: Optional[Callable[[str, str], Awaitable[None]]] = None,
        on_delay_elapsed: Optional[Callable[[str], None]] = None,
    ) -> None:
        """Wire matchmaking in: ``is_searching(player_id)`` guards create/join (Req 42.5);
        ``on_aborted(room_code, remaining_player_id)`` is awaited when a Matchmade_Room is
        deleted during the Match_Found_Delay (Req 42.14); ``on_delay_elapsed(room_code)``
        is called when the delay ends normally."""
        self._is_searching = is_searching
        self._on_match_found_aborted = on_aborted
        self._on_match_found_elapsed = on_delay_elapsed

    def add_lobby_listener(self, listener: Callable[[Room, float], Awaitable[None]]) -> None:
        """Register `async listener(room, now)` awaited inside the Room worker each time
        the Room returns to LOBBY (rematch or results timeout)."""
        self._lobby_listeners.append(listener)

    # -------------------------------------------------------------- queries

    def is_player_in_active_match(self, player_id: Any) -> bool:
        """True while the Player's Room is in COUNTDOWN or RACING (Req 28.12)."""
        code = self.registry.room_code_of(str(player_id))
        room = self.registry.rooms.get(code) if code else None
        return room is not None and room.state in (RoomState.COUNTDOWN, RoomState.RACING)

    # --------------------------------------------------------------- public

    async def create_room(
        self, player_id: str, username: str, sid: Optional[str] = None
    ) -> dict[str, Any]:
        """Req 3.1-3.3: unique code, caller is Host; starts the Room worker."""
        if self._is_searching(player_id):
            raise AlreadySearching()
        room = self.registry.create_room(player_id, username, self._clock())
        room.members[player_id].sid = sid  # channel bound to the Member (Req 23.1)
        self._ms.register_room(room)
        return broadcast.room_state_view(room)

    async def join_room(
        self,
        room_code: str,
        player_id: str,
        username: str,
        network_address: str,
        sid: Optional[str] = None,
    ) -> dict[str, Any]:
        """Req 4, 40.4. Every attempt is rate limited before anything else."""
        if self._is_searching(player_id):
            raise AlreadySearching()
        self._check_join_rate(player_id, network_address)
        code = validate_room_code(room_code)
        if code not in self.registry.rooms:
            raise RoomNotFound()
        return await self._submit(code, ROOM_JOIN, (player_id, username, sid))

    async def create_ai_room(
        self,
        player_id: str,
        username: str,
        sid: Optional[str],
        difficulty: str,
        loadout: Optional[Sequence[str]] = None,
    ) -> dict[str, Any]:
        """vs-AI: a private Room holding the Player and one bot Member (mode "AI").

        ``loadout`` (optional) is validated like ``set_loadout``; otherwise the Loadout
        auto-fills from owned Powers at Countdown. The Countdown is started separately
        (``start_ai_countdown``), so the caller can join the Socket.IO room first.
        """
        if self._is_searching(player_id):
            raise AlreadySearching()
        stored: Optional[list[str]] = None
        if loadout is not None:
            owned = await self._owned(player_id)
            if owned is None:
                raise LoadoutInvalid()
            stored = validate_loadout(list(loadout), owned)
        bot_loadout = random.SystemRandom().sample(sorted(OFFENSIVE_POWERS), 4)
        room = self.registry.create_ai_room(
            player_id, username, difficulty, make_bot_id(difficulty),
            bot_username(difficulty), bot_loadout, self._clock(),
        )
        room.members[player_id].sid = sid
        if stored is not None:
            room.members[player_id].loadout = stored
        self._ms.register_room(room)
        return broadcast.room_state_view(room)

    async def start_ai_countdown(self, room_code: str) -> bool:
        """Start (or restart) the Countdown of an AI Room at once: no lobby/ready step."""
        return await self._submit(room_code, AI_START, None)

    async def create_matchmade_room(
        self,
        first: tuple[Any, ...],
        second: tuple[Any, ...],
    ) -> dict[str, Any]:
        """Req 42.10-42.13: Room for two paired Players; ``first`` is Host."""
        pa, na, sa = first[0], first[1], first[2]
        la = first[3] if len(first) > 3 else None
        pb, nb, sb = second[0], second[1], second[2]
        lb = second[3] if len(second) > 3 else None
        now = self._clock()
        room = self.registry.create_matchmade_room((pa, na), (pb, nb), now)
        room.members[pa].sid = sa
        room.members[pb].sid = sb
        for pid, chosen in ((pa, la), (pb, lb)):
            if chosen:
                try:
                    inv = await self._owned(pid)
                    if inv is not None:
                        room.members[pid].loadout = validate_loadout(list(chosen), inv)
                except LoadoutInvalid:
                    pass
        self._ms.register_room(room)
        delay = self._config["match_found_delay_seconds"]
        self._schedule_timer(room.room_code, MATCH_FOUND_END, room.room_code, delay)
        server_ms = self._to_ms(now)
        starts_ms = self._to_ms(now + delay)
        for me, opp_name in ((pa, nb), (pb, na)):
            await self._emit(room.room_code, "match_found", {
                "room_code": room.room_code,
                "opponent_username": opp_name,
                "match_found_delay_seconds": delay,
                "countdown_starts_at_ms": starts_ms,
                "server_time_ms": server_ms,
            }, [me])
        await self._emit(room.room_code, "room_state", broadcast.room_state_view(room), [pa, pb])
        return broadcast.room_state_view(room)

    async def rename_member(self, player_id: str, username: str) -> None:
        """Update member display name inside any active room and broadcast immediately."""
        code = self.registry.room_code_of(player_id)
        room = self.registry.rooms.get(code) if code else None
        if room is not None and player_id in room.members:
            room.members[player_id].username = username
            await self._broadcast_room(room)

    async def leave_room(self, player_id: str) -> dict[str, Any]:
        return await self._submit(self._code_of(player_id), ROOM_LEAVE, player_id)

    async def toggle_ready(self, player_id: str, ready: bool) -> dict[str, Any]:
        return await self._submit(self._code_of(player_id), ROOM_TOGGLE_READY, (player_id, bool(ready)))

    async def request_rematch(self, player_id: str) -> dict[str, Any]:
        return await self._submit(self._code_of(player_id), ROOM_REMATCH, player_id)

    async def set_loadout(self, player_id: str, powers: Any) -> list[str]:
        """Store the Player's Loadout (Req 45.6-45.8). Raises ``LoadoutInvalid`` or
        ``NotInLobby``; returns the stored Loadout."""
        return await self._submit(self._code_of(player_id), ROOM_SET_LOADOUT, (player_id, powers))

    async def _owned(self, player_id: str) -> Optional[Mapping[str, int]]:
        """Owned charges of a Player; ``{}`` without a lookup, None if the lookup failed."""
        if is_bot_id(player_id):  # a bot owns every Power (never read from or written to the DB)
            return {p: 99 for p in POWERS}
        if self._inventory_lookup is None:
            return {}
        try:
            return await self._inventory_lookup(player_id)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("inventory lookup failed for loadout")
            return None

    async def on_channel_lost_during_countdown(self, room_code: str, player_id: str) -> bool:
        """Cancel a running Countdown because ``player_id`` lost the channel (Req 7.5, 23.8).

        Returns True if a Countdown was cancelled. Grace timers are 11.6/10.9.
        """
        try:
            res = await self._ms.submit(room_code, ROOM_CHANNEL_LOST, player_id)
        except RoomNotRegistered:
            return False
        return bool(res)

    def evict_expired_limits(self) -> int:
        """Drop join windows that have fully elapsed; return how many."""
        now = self._clock()
        window = self._config["join_window_seconds"]
        n = 0
        for table in (self._join_by_player, self._join_by_address):
            stale = [k for k, s in table.items() if now >= s.window_start + window]
            for k in stale:
                del table[k]
            n += len(stale)
        return n

    async def drain(self) -> None:
        """Wait for background room-deletion tasks."""
        while self._background:
            await asyncio.gather(*list(self._background), return_exceptions=True)
            await asyncio.sleep(0)

    async def shutdown(self) -> None:
        for task in list(self._timers.values()):
            task.cancel()
        await asyncio.gather(*list(self._timers.values()), return_exceptions=True)
        self._timers.clear()
        await self.drain()

    # -------------------------------------------------------------- helpers

    def _code_of(self, player_id: str) -> str:
        code = self.registry.room_code_of(player_id)
        if code is None:
            raise NotAMember()
        return code

    async def _submit(self, code: str, kind: str, payload: Any) -> Any:
        try:
            return await self._ms.submit(code, kind, payload)
        except RoomNotRegistered:
            raise RoomNotFound() from None

    def _check_join_rate(self, player_id: str, address: str) -> None:
        now = self._clock()
        window = self._config["join_window_seconds"]
        ok_p, sp = try_increment(
            self._join_by_player.get(player_id) or FixedWindowCounterState(now),
            now, window, self._config["join_limit_per_player"],
        )
        ok_a, sa = try_increment(
            self._join_by_address.get(address) or FixedWindowCounterState(now),
            now, window, self._config["join_limit_per_address"],
        )
        self._join_by_player[player_id] = sp
        self._join_by_address[address] = sa
        if not (ok_p and ok_a):
            raise RateLimited()

    async def _emit(
        self, room_code: str, name: str, payload: dict[str, Any],
        recipients: Optional[Sequence[str]] = None,
    ) -> None:
        try:
            await self._notify(room_code, name, payload, recipients)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("notifier failed for %s", name)

    async def _broadcast_room(self, room: Room) -> None:
        await self._emit(room.room_code, "room_state", broadcast.room_state_view(room))

    # --------------------------------------------------------------- timers

    def _cancel_timer(self, room_code: str, kind: str) -> None:
        task = self._timers.pop((room_code, kind), None)
        if task is not None:
            task.cancel()

    def _schedule_timer(self, room_code: str, kind: str, match_id: str, delay: float) -> None:
        self._cancel_timer(room_code, kind)
        task = asyncio.get_running_loop().create_task(self._timer(room_code, kind, match_id, delay))
        self._timers[(room_code, kind)] = task

        def _done(t: "asyncio.Task[None]") -> None:
            if self._timers.get((room_code, kind)) is t:
                del self._timers[(room_code, kind)]

        task.add_done_callback(_done)

    async def _timer(self, room_code: str, kind: str, match_id: str, delay: float) -> None:
        await self._sleep(delay)
        try:
            await self._ms.submit(room_code, kind, match_id)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # room gone, worker stopped, ...
            logger.debug("timer %s for %s dropped: %s", kind, room_code, type(exc).__name__)

    # ------------------------------------------------------------- handlers

    async def _h_join(self, ctx: EventContext, event: RoomEvent) -> dict[str, Any]:
        player_id, username, *rest = event.payload
        room = self.registry.join_room(ctx.room.room_code, player_id, username, ctx.now)
        room.members[player_id].sid = rest[0] if rest else None
        await self._broadcast_room(room)
        await self._maybe_start_countdown(ctx)
        return broadcast.room_state_view(room)

    async def _h_set_loadout(self, ctx: EventContext, event: RoomEvent) -> list[str]:
        player_id, powers = event.payload
        room = ctx.room
        if player_id not in room.members:
            raise NotAMember()
        if room.state is not RoomState.LOBBY:  # reject before the database read
            raise NotInLobby()
        inventory = await self._owned(player_id)
        if inventory is None:  # database failure: nothing can be verified
            raise LoadoutInvalid()
        return room.set_loadout(player_id, powers, inventory)

    async def _h_toggle_ready(self, ctx: EventContext, event: RoomEvent) -> dict[str, Any]:
        player_id, ready = event.payload
        room = ctx.room
        cancelled = room.set_ready(player_id, ready)
        if cancelled:
            logger.info("room_state room=%s COUNTDOWN->LOBBY player=%s reason=not_ready", room.room_code, player_id)
            self._cancel_timer(room.room_code, COUNTDOWN_END)
            await self._emit(room.room_code, "countdown_cancelled",
                             broadcast.countdown_cancelled_view("member_not_ready"))
        await self._broadcast_room(room)
        await self._maybe_start_countdown(ctx)
        return {"ok": True}

    async def _h_leave(self, ctx: EventContext, event: RoomEvent) -> dict[str, Any]:
        player_id = event.payload
        room = ctx.room
        if self.registry.room_code_of(player_id) != room.room_code:
            raise NotAMember()
        if room.match_found_pending:
            return await self._abort_match_found(ctx, player_id)
        effects_before = self._ms.collect_effects(room.current_match)
        _, result = self.registry.leave_room(player_id, ctx.now)
        if (
            not result.room_empty
            and room.mode == "AI"
            and all(m.is_bot for m in room.members.values())
        ):  # the human left a vs-AI Room: destroy it (the bot stops with it)
            self.registry.delete_room(room.room_code)
            result.room_empty = True
        await self._ms.emit_ended_effects(room.room_code, effects_before, room.current_match)
        if result.countdown_cancelled:
            logger.info("room_state room=%s COUNTDOWN->LOBBY player=%s reason=member_left", room.room_code, player_id)
            self._cancel_timer(room.room_code, COUNTDOWN_END)
            await self._emit(room.room_code, "countdown_cancelled",
                             broadcast.countdown_cancelled_view("member_left"))
        if result.room_empty:
            self._cancel_timer(room.room_code, COUNTDOWN_END)
            self._cancel_timer(room.room_code, RESULTS_TIMEOUT)
            task = asyncio.get_running_loop().create_task(self._ms.unregister_room(room.room_code))
            self._background.add(task)
            task.add_done_callback(self._background.discard)
            return {"ok": True, "room_deleted": True}
        await self._broadcast_room(room)
        # Early exit forfeit in a 1v1 duel: remaining opponent wins automatically at once.
        if (
            result.marked_dnf
            and room.current_match is not None
            and len(active_player_ids(room.current_match)) <= 1
        ):
            await self._ms.close_match_now(ctx)
        # Req 7.1: if the leave cancelled a Countdown and the remaining 2-4 members
        # are all still Ready, a new Countdown starts at once (fresh Match_Id).
        await self._maybe_start_countdown(ctx)
        return {"ok": True, "room_deleted": False}

    async def _abort_match_found(self, ctx: EventContext, leaver: str) -> dict[str, Any]:
        """A member left / lost the channel during the Match_Found_Delay (Req 42.14):
        delete the Room and hand the remaining Player back for re-queueing."""
        room = ctx.room
        code = room.room_code
        remaining = [p for p in room.members if p != leaver]
        self._cancel_timer(code, MATCH_FOUND_END)
        self.registry.delete_room(code)
        logger.info("matchmade_room_aborted room=%s leaver=%s remaining=%s", code, leaver, ",".join(remaining))
        if self._on_match_found_aborted is not None:
            for pid in remaining:
                await self._on_match_found_aborted(code, pid)
        # Stop the worker only after all awaits (it would cancel this very handler).
        task = asyncio.get_running_loop().create_task(self._ms.unregister_room(code))
        self._background.add(task)
        task.add_done_callback(self._background.discard)
        return {"ok": True, "room_deleted": True}

    async def _h_match_found_end(self, ctx: EventContext, event: RoomEvent) -> bool:
        room = ctx.room
        if not room.match_found_pending or event.payload != room.room_code:
            return False  # stale timer
        room.match_found_pending = False
        for m in room.members.values():
            m.ready = True  # Req 42.13: no Ready action needed
        if self._on_match_found_elapsed is not None:
            self._on_match_found_elapsed(room.room_code)
        await self._maybe_start_countdown(ctx)
        return True

    async def handle_leave(self, ctx: EventContext, player_id: str) -> dict[str, Any]:
        """Run the leave logic from inside the Room worker (used by background jobs)."""
        return await self._h_leave(ctx, RoomEvent(ROOM_LEAVE, player_id))

    def discard_room(self, room_code: str) -> None:
        """Delete a Room from inside its worker (idle cleanup, Req 3.4).

        Releases the code and members; the worker is stopped by a background task
        (never from inside itself).
        """
        self._cancel_timer(room_code, COUNTDOWN_END)
        self._cancel_timer(room_code, RESULTS_TIMEOUT)
        self.registry.delete_room(room_code)
        task = asyncio.get_running_loop().create_task(self._ms.unregister_room(room_code))
        self._background.add(task)
        task.add_done_callback(self._background.discard)

    async def _h_channel_lost(self, ctx: EventContext, event: RoomEvent) -> bool:
        player_id = event.payload
        room = ctx.room
        if room.match_found_pending and player_id in room.members:
            await self._abort_match_found(ctx, player_id)  # Req 42.14: no grace period
            return False  # no Countdown was cancelled
        if room.state is not RoomState.COUNTDOWN or player_id not in room.members:
            return False
        room.cancel_countdown(player_id)
        logger.info("room_state room=%s COUNTDOWN->LOBBY player=%s reason=channel_lost", room.room_code, player_id)
        self._cancel_timer(room.room_code, COUNTDOWN_END)
        await self._emit(room.room_code, "countdown_cancelled",
                         broadcast.countdown_cancelled_view("channel_lost"))
        await self._broadcast_room(room)
        return True

    async def _maybe_start_countdown(self, ctx: EventContext) -> None:
        room = ctx.room
        if not room.can_start_countdown():
            return
        kwargs: dict[str, Any] = {"countdown_seconds": self._countdown_seconds}
        if self._new_match_id is not None:
            kwargs["new_match_id"] = self._new_match_id
        kwargs["stream_min_length"] = self._config["min_stream_length"]  # Req 43.2
        kwargs["inventories"] = {pid: await self._owned(pid) for pid in room.members}  # Req 45.9
        if not room.can_start_countdown():  # the awaits above let nothing else run in this worker
            return
        match = room.start_countdown(ctx.now, self._passages(), self._rng, **kwargs)
        logger.info(
            "room_state room=%s match=%s LOBBY->COUNTDOWN players=%s",
            room.room_code, match.match_id, ",".join(room.members),
        )
        await self._broadcast_room(room)
        await self._emit(
            room.room_code, "match_countdown",
            broadcast.match_countdown_view(match, self._to_ms(ctx.now), self._to_ms,
                                         self._config["match_duration_seconds"]),
        )
        for pid in match.players:  # each Player's own snapshot, to their own session only
            await self._emit(
                room.room_code, "loadout_snapshot",
                broadcast.loadout_snapshot_view(match, pid), [pid],
            )
        self._schedule_timer(room.room_code, COUNTDOWN_END, match.match_id, self._countdown_seconds)

    async def _h_countdown_end(self, ctx: EventContext, event: RoomEvent) -> bool:
        room = ctx.room
        match = room.current_match
        if (
            match is None
            or match.match_id != event.payload
            or room.state is not RoomState.COUNTDOWN
        ):
            return False  # stale timer
        deadline = match.countdown_deadline
        if deadline is not None and ctx.now < deadline:  # timer woke early
            self._schedule_timer(room.room_code, COUNTDOWN_END, match.match_id, deadline - ctx.now)
            return False
        room.begin_racing(ctx.now, self._config["match_duration_seconds"])
        prepare_racing(match, self._config, ctx.now)  # sequences 0, buckets full (7.3)
        self._ms.schedule_deadline(room, match)  # MATCH_DEADLINE timer (Req 43.7)
        logger.info(
            "room_state room=%s match=%s COUNTDOWN->RACING players=%s",
            room.room_code, match.match_id, ",".join(match.players),
        )
        await self._emit(room.room_code, "match_started", broadcast.match_started_view(match, self._to_ms))
        await self._broadcast_room(room)
        return True

    # ---------------------------------------------------- results / rematch

    async def _on_match_closed(self, room: Room, match: Match) -> None:
        """Closure listener (runs in the worker): start the results timeout (6.5)."""
        await self._broadcast_room(room)
        self._schedule_timer(
            room.room_code, RESULTS_TIMEOUT, match.match_id,
            self._config["results_to_lobby_seconds"],
        )

    async def _return_to_lobby(self, room: Room) -> None:
        self._cancel_timer(room.room_code, RESULTS_TIMEOUT)
        power_service.clear_room_effects(room)  # Req 17.9
        room.return_to_lobby()
        logger.info("room_state room=%s FINISHED->LOBBY players=%s", room.room_code, ",".join(room.members))
        await self._emit(room.room_code, "room_returned_to_lobby",
                         broadcast.room_returned_to_lobby_view(room))
        await self._broadcast_room(room)
        for listener in self._lobby_listeners:
            try:
                await listener(room, self._clock())
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("lobby listener failed for %s", room.room_code)

    async def _h_rematch(self, ctx: EventContext, event: RoomEvent) -> dict[str, Any]:
        room = ctx.room
        if event.payload not in room.members:
            raise NotAMember()
        if room.mode == "AI":  # rematch vs the same bot difficulty, countdown at once
            started = await self._h_ai_start(ctx, event)
            return {"ok": True, "returned": started}
        if room.state is not RoomState.FINISHED:
            return {"ok": True, "returned": False}
        await self._return_to_lobby(room)
        return {"ok": True, "returned": True}

    async def _h_ai_start(self, ctx: EventContext, event: RoomEvent) -> bool:
        """AI Room: return to LOBBY if FINISHED, mark everyone Ready and start the Countdown."""
        room = ctx.room
        if room.mode != "AI":
            return False
        if room.state is RoomState.FINISHED:
            await self._return_to_lobby(room)
        if room.state is not RoomState.LOBBY:
            return False
        for m in room.members.values():
            m.ready = True
        await self._maybe_start_countdown(ctx)
        return room.state is RoomState.COUNTDOWN

    async def _h_results_timeout(self, ctx: EventContext, event: RoomEvent) -> bool:
        room = ctx.room
        match = room.current_match
        if room.state is not RoomState.FINISHED or match is None or match.match_id != event.payload:
            return False
        await self._return_to_lobby(room)
        return True
