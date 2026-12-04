"""Match service: per-Room ordered event queue, worker and keystroke handling.

Requirements 9.1, 9.4, 9.11, 33.2, 33.6, 36.1.

Each registered Room gets exactly one ``asyncio.Queue`` and one worker task.
Every state-changing Room event is submitted with ``submit`` and processed
strictly one at a time in dequeue order. The worker assigns the
Room_Queue_Sequence at dequeue (stored in ``Room.next_room_queue_sequence``)
and reads the monotonic Game_Server_Clock once per event; both are given to
the pure engines (``typing_engine``, ``domain.match``, ``ranking``).

Extension points
----------------
* ``register_handler(kind, handler)``: handlers are ``async def h(ctx, event)``
  and run inside the worker, so they may mutate the Room freely. 10.3 registers
  ``ACTIVATE_POWER``, 10.6 registers room actions, 10.9 timers submit
  ``CHECK_CLOSURE`` (or call ``check_closure``).
* ``EventContext``: ``room``, ``now`` (monotonic), ``sequence``
  (Room_Queue_Sequence), ``runtime`` and ``service``.
* ``Notifier``: async callable ``(room_code, event_name, payload, recipients)``.
  Events emitted here: ``match_started``,
  ``winner_declared`` and ``match_results`` (``coins_granted`` is None in it,
  payment happens afterwards in the background).
* ``MatchService.close_match_if_due`` is available to handlers that change who
  is Active (for example a leave); it runs automatically after every event.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable, Optional, Protocol, Sequence
from uuid import UUID

from app.config import GameConfig
from app.domain import ranking, typing_engine
from app.domain.ai import is_bot_id
from app.services.guest_store import is_guest_id
from app.domain.errors import DomainError
from app.domain.match import Match, MatchState, average_held_wpm, close_reason, record_wpm_samples
from app.domain.power_engine import Effect
from app.domain.rate_limit import TokenBucketState
from app.realtime import broadcast
from app.domain.room import Room
from app.domain.typing_engine import (
    KeystrokeEvent,
    MatchStatusView,
    PlayerTypingState,
    correct_prefix_length,
)
from app.services.economy_service import (
    TimedClosedMatchResult,
    TimedPlayerMatchResult,
)

logger = logging.getLogger("hextype.match")

KEYSTROKE = "KEYSTROKE"
BEGIN_RACING = "BEGIN_RACING"
CHECK_CLOSURE = "CHECK_CLOSURE"
MATCH_DEADLINE = "MATCH_DEADLINE"


class MatchServiceError(DomainError):
    """Base class for match service errors."""


class RoomNotRegistered(MatchServiceError):
    """The Room has no worker (never registered or already removed)."""


class RoomWorkerStopped(MatchServiceError):
    """The event was discarded because the Room worker stopped."""


class UnknownEventKind(MatchServiceError):
    """No handler is registered for the event kind."""


class Notifier(Protocol):
    async def __call__(
        self,
        room_code: str,
        event_name: str,
        payload: dict[str, Any],
        recipients: Optional[Sequence[str]] = None,
    ) -> None: ...


async def null_notifier(
    room_code: str,
    event_name: str,
    payload: dict[str, Any],
    recipients: Optional[Sequence[str]] = None,
) -> None:
    return None


@dataclass(frozen=True)
class KeystrokeRequest:
    """Keystroke submitted by a channel. ``player_id`` comes from the channel
    binding, never from the client payload (Req 35.3)."""

    player_id: str
    match_id: str
    event_id: str
    sequence_number: int
    key: str


@dataclass
class RoomEvent:
    kind: str
    payload: Any = None
    future: "asyncio.Future[Any]" = field(default=None)  # type: ignore[assignment]


@dataclass
class RoomRuntime:
    room: Room
    queue: "asyncio.Queue[RoomEvent]"
    task: Optional["asyncio.Task[None]"] = None
    # elapsed seconds (since Start_Time) of each player's last accepted keystroke
    last_accept_elapsed: dict[str, float] = field(default_factory=dict)
    stopped: bool = False


@dataclass(frozen=True)
class EventContext:
    service: "MatchService"
    runtime: RoomRuntime
    now: float  # Game_Server_Clock (monotonic) at dequeue
    sequence: int  # Room_Queue_Sequence

    @property
    def room(self) -> Room:
        return self.runtime.room


Handler = Callable[[EventContext, RoomEvent], Awaitable[Any]]


class _Economy(Protocol):
    async def close_and_pay(self, result: TimedClosedMatchResult) -> Any: ...


def prepare_racing(match: Match, config: GameConfig, now: float) -> None:
    """Reset sequences/Event_Ids and fill every token bucket (Req 7.3, 36.8, 37.1).

    Call right after the Match enters RACING.
    """
    capacity = config["bucket_capacity"]
    for p in match.players.values():
        p.typing = typing_engine.reset_for_racing(p.typing)
        p.rate_bucket = TokenBucketState.full(capacity, now)


def _default_epoch_ms(t: float) -> int:
    return int((time.time() + (t - time.monotonic())) * 1000)


class MatchService:
    def __init__(
        self,
        config: GameConfig,
        economy: Optional[_Economy] = None,
        notifier: Notifier = null_notifier,
        clock: Callable[[], float] = time.monotonic,
        wall_clock: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
        queue_maxsize: int = 0,
        to_epoch_ms: Callable[[float], int] = _default_epoch_ms,
        sleep: Callable[[float], Awaitable[Any]] = asyncio.sleep,
    ) -> None:
        self._sleep = sleep
        self._deadline_timers: dict[str, "asyncio.Task[None]"] = {}
        self._to_ms = to_epoch_ms
        self._config = config
        self._economy = economy
        self._notify = notifier
        self._clock = clock
        self._wall_clock = wall_clock
        self._queue_maxsize = queue_maxsize
        self._runtimes: dict[str, RoomRuntime] = {}
        self._handlers: dict[str, Handler] = {
            KEYSTROKE: self._handle_keystroke,
            BEGIN_RACING: self._handle_begin_racing,
            CHECK_CLOSURE: self._handle_check_closure,
            MATCH_DEADLINE: self._handle_match_deadline,
        }
        self._background: set["asyncio.Task[Any]"] = set()
        self._closure_listeners: list[Callable[[Room, Match], Awaitable[None]]] = []

    # ------------------------------------------------------------ lifecycle

    def add_closure_listener(self, listener: Callable[[Room, Match], Awaitable[None]]) -> None:
        """Register ``async listener(room, match)``, awaited inside the Room worker
        right after a Match closes (used by the room service for Req 6.5)."""
        self._closure_listeners.append(listener)

    def register_handler(self, kind: str, handler: Handler) -> None:
        self._handlers[kind] = handler

    def register_room(self, room: Room) -> RoomRuntime:
        """Create the Room's queue and start its single worker task."""
        if room.room_code in self._runtimes:
            return self._runtimes[room.room_code]
        rt = RoomRuntime(room, asyncio.Queue(self._queue_maxsize))
        rt.task = asyncio.get_running_loop().create_task(
            self._worker(rt), name=f"room-worker-{room.room_code}"
        )
        self._runtimes[room.room_code] = rt
        return rt

    async def unregister_room(self, room_code: str) -> None:
        """Stop the worker and fail any events still queued."""
        rt = self._runtimes.pop(room_code, None)
        if rt is None:
            return
        rt.stopped = True
        self.cancel_deadline(room_code)
        if rt.task is not None:
            rt.task.cancel()
            try:
                await rt.task
            except asyncio.CancelledError:
                pass
        while not rt.queue.empty():
            ev = rt.queue.get_nowait()
            if ev.future is not None and not ev.future.done():
                ev.future.set_exception(RoomWorkerStopped(room_code))

    def has_room(self, room_code: str) -> bool:
        return room_code in self._runtimes

    async def drain(self) -> None:
        """Wait for scheduled background work (payments)."""
        while self._background:
            await asyncio.gather(*list(self._background), return_exceptions=True)
            await asyncio.sleep(0)  # let done-callbacks discard finished tasks

    # ------------------------------------------------------------ submission

    async def submit(self, room_code: str, kind: str, payload: Any = None) -> Any:
        """Queue an event and await its result (raises if the handler failed)."""
        rt = self._runtimes.get(room_code)
        if rt is None or rt.stopped:
            raise RoomNotRegistered(room_code)
        fut: "asyncio.Future[Any]" = asyncio.get_running_loop().create_future()
        await rt.queue.put(RoomEvent(kind, payload, fut))
        return await fut

    async def submit_keystroke(self, room_code: str, request: KeystrokeRequest) -> dict[str, Any]:
        return await self.submit(room_code, KEYSTROKE, request)

    async def begin_racing(self, room_code: str) -> Match:
        """Countdown elapsed: enter RACING and reset sequences/buckets."""
        return await self.submit(room_code, BEGIN_RACING)

    async def check_closure(self, room_code: str) -> bool:
        """For timers (Match_Deadline). True if closed."""
        return await self.submit(room_code, CHECK_CLOSURE)

    # ---------------------------------------------------------------- worker

    async def _worker(self, rt: RoomRuntime) -> None:
        room = rt.room
        while True:
            event = await rt.queue.get()
            ctx: Optional[EventContext] = None
            try:
                room.next_room_queue_sequence += 1
                ctx = EventContext(
                    self, rt, self._clock(), room.next_room_queue_sequence
                )
                handler = self._handlers.get(event.kind)
                if handler is None:
                    raise UnknownEventKind(event.kind)
                result = await handler(ctx, event)
                if event.future is not None and not event.future.done():
                    event.future.set_result(result)
            except asyncio.CancelledError:
                if event.future is not None and not event.future.done():
                    event.future.set_exception(RoomWorkerStopped(room.room_code))
                raise
            except Exception as exc:
                logger.exception("room %s event %s failed", room.room_code, event.kind)
                if event.future is not None and not event.future.done():
                    event.future.set_exception(exc)
            finally:
                rt.queue.task_done()
            if ctx is None:
                continue
            try:
                await self.close_match_if_due(ctx)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("room %s closure check failed", room.room_code)

    @staticmethod
    def collect_effects(match: Optional[Match]) -> list[Effect]:
        """Snapshot of every Effect currently held by the Match's players."""
        if match is None:
            return []
        return [e for p in match.players.values() for e in p.active_effects]

    async def emit_ended_effects(
        self, room_code: str, before: Sequence[Effect], match: Optional[Match]
    ) -> list[Effect]:
        """Broadcast ``effect_expired`` for each Effect in ``before`` that is gone now.

        Used where the domain clears Effects early (Finish, DNF, closure; Req 17.5).
        """
        if not before:
            return []
        alive = {id(e) for e in self.collect_effects(match)}
        ended = [e for e in before if id(e) not in alive]
        for e in ended:
            await self._emit(
                room_code, "effect_expired",
                {**broadcast.effect_event_view(e, self._to_ms), "reason": "expired"},
            )
        return ended

    async def _emit(self, room_code: str, name: str, payload: dict[str, Any],
                    recipients: Optional[Sequence[str]] = None) -> None:
        try:
            await self._notify(room_code, name, payload, recipients)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("notifier failed for %s", name)

    # -------------------------------------------------------------- handlers

    async def _handle_begin_racing(self, ctx: EventContext, event: RoomEvent) -> Match:
        room = ctx.room
        match = room.begin_racing(ctx.now, self._config["match_duration_seconds"])  # Req 43.1
        prepare_racing(match, self._config, ctx.now)
        self.schedule_deadline(room, match)  # Req 43.7
        await self._emit(room.room_code, "match_started", broadcast.match_started_view(match, self._to_ms))
        return match

    async def _handle_check_closure(self, ctx: EventContext, event: RoomEvent) -> bool:
        return await self.close_match_if_due(ctx)

    async def _handle_match_deadline(self, ctx: EventContext, event: RoomEvent) -> bool:
        """MATCH_DEADLINE (Req 43.7): close the Match if its deadline has passed.

        A timer that woke early re-arms for the remainder; a stale event (no RACING
        Match) is ignored.
        """
        if await self.close_match_if_due(ctx):
            return True
        match = ctx.room.current_match
        if (
            match is not None
            and match.state is MatchState.RACING
            and match.max_duration_deadline is not None
            and ctx.now < match.max_duration_deadline
        ):
            self.schedule_deadline(ctx.room, match)
        return False

    async def enforce_deadline(self, ctx: EventContext) -> bool:
        """Deadline rule head check (Req 43.5): close a RACING Match that is due.

        Handlers call this first, so an event dequeued at or after the deadline
        sees a Closed_Match and is rejected with MATCH_CLOSED.
        """
        return await self.close_match_if_due(ctx)

    def schedule_deadline(self, room: Room, match: Match) -> None:
        """Arm the per-Match timer that submits MATCH_DEADLINE (Req 43.7)."""
        code = room.room_code
        self.cancel_deadline(code)
        deadline = match.max_duration_deadline
        if deadline is None:
            return

        async def _run() -> None:
            try:
                await self._sleep(max(0.0, deadline - self._clock()))
                # Leave the registry before submitting, so closure does not cancel us.
                if self._deadline_timers.get(code) is task:
                    del self._deadline_timers[code]
                if code in self._runtimes:
                    await self.submit(code, MATCH_DEADLINE)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("deadline timer failed for room %s", code)

        task = asyncio.get_running_loop().create_task(_run(), name=f"deadline-{code}")
        self._deadline_timers[code] = task

    def cancel_deadline(self, room_code: str) -> None:
        """Cancel the Room's pending deadline timer, if any (Req 43.7)."""
        task = self._deadline_timers.pop(room_code, None)
        if task is not None and not task.done():
            task.cancel()

    async def _handle_keystroke(self, ctx: EventContext, event: RoomEvent) -> dict[str, Any]:
        req: KeystrokeRequest = event.payload
        room = ctx.room
        await self.enforce_deadline(ctx)  # Req 43.5: a due Match closes before S2
        match = room.current_match
        cls = room.classify_match_id(req.match_id)
        mp = match.players.get(req.player_id) if match is not None else None
        is_member = req.player_id in room.members and not (cls == "CURRENT" and mp is None)

        capacity = self._config["bucket_capacity"]
        rate = self._config["bucket_rate_per_second"]
        state = mp.typing if mp is not None else PlayerTypingState()
        bucket = mp.rate_bucket if mp is not None else TokenBucketState.full(capacity, ctx.now)
        passage = match.passage_text if match is not None else ""
        status = MatchStatusView(
            is_member=is_member,
            is_current_match=cls == "CURRENT",
            is_closed_match=cls == "CLOSED",
            match_state=match.state.value if match is not None else "LOBBY",
            player_dnf=mp is not None and mp.status == "DNF",
            start_time=(match.start_time or 0.0) if match is not None else 0.0,
        )
        res = typing_engine.process_keystroke(
            passage,
            state,
            bucket,
            mp.active_effects if mp is not None else (),
            KeystrokeEvent(req.match_id, req.event_id, req.sequence_number, req.key),
            status,
            ctx.now,
            rate,
            capacity,
            room_queue_sequence=ctx.sequence,
            shifted_positions=mp.shifted_positions if mp is not None else frozenset(),
        )
        if mp is not None and is_member:
            if match is not None and match.state is MatchState.RACING and mp.status == "ACTIVE":
                record_wpm_samples(match, mp, ctx.now)
            mp.typing = res.state
            mp.shifted_positions = res.shifted_positions
            mp.rate_bucket = res.bucket
        payload = res.result.to_payload(compact=True)  # Req 43.19
        if match is None or mp is None or not is_member:
            return payload

        if isinstance(res.result, typing_engine.KeystrokeAck):
            ctx.runtime.last_accept_elapsed[req.player_id] = ctx.now - (match.start_time or 0.0)
        # Req 43.23: no Finish by completing the text and no player_finished event.
        return payload

    # --------------------------------------------------------------- closure

    async def close_match_if_due(self, ctx: EventContext) -> bool:
        """Close the RACING Match if a closure condition holds at ``ctx.now``."""
        room = ctx.room
        match = room.current_match
        if match is None or match.state is not MatchState.RACING:
            return False
        if close_reason(match, ctx.now) is None:
            return False
        return await self.close_match_now(ctx)

    async def close_match_now(self, ctx: EventContext) -> bool:
        """Immediately close an open RACING Match (used on deadline, all done, or forfeit exit)."""
        room = ctx.room
        match = room.current_match
        if match is None or match.state is not MatchState.RACING:
            return False
        before = self.collect_effects(match)
        self.cancel_deadline(room.room_code)
        # Req 43.14: Players disconnected within grace become DNF at closure.
        disconnected = [
            pid for pid, m in room.members.items() if m.disconnect_grace_deadline is not None
        ]
        room.close_current_match(disconnected, ctx.now)  # freezes results (Req 9.12)
        await self.emit_ended_effects(room.room_code, before, match)
        ranked = rank_match(match)
        logger.info(
            "match_state room=%s match=%s RACING->FINISHED winner=%s players=%s",
            room.room_code, match.match_id, match.winner_id, ",".join(match.players),
        )
        result = build_closed_result(
            match, ranked, ctx.runtime.last_accept_elapsed,
            ctx.now, self._wall_clock(),
        )
        payload = results_payload(match, ranked, ctx.runtime.last_accept_elapsed, ctx.now)
        if match.winner_id is not None:  # Req 43.13: before match_results
            await self._emit(
                room.room_code, "winner_declared", broadcast.winner_declared_view(match.winner_id)
            )
        await self._emit(room.room_code, "match_results", payload)
        for listener in self._closure_listeners:
            try:
                await listener(room, match)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("closure listener failed for %s", room.room_code)
        if self._economy is not None:
            task = asyncio.get_running_loop().create_task(
                self._pay(result, room.room_code, payload)
            )
            self._background.add(task)
            task.add_done_callback(self._background.discard)
        return True

    async def _pay(
        self,
        result: TimedClosedMatchResult,
        room_code: str,
        frozen_payload: Optional[dict[str, Any]] = None,
    ) -> None:
        try:
            assert self._economy is not None
            outcome = await self._economy.close_and_pay(result)
        except Exception:
            logger.exception("close_and_pay failed for match %s", result.match_id)
            return
        payment = getattr(outcome, "payment", None)
        guest_rewards = list(getattr(outcome, "guest_rewards", None) or [])
        if frozen_payload is None:
            return
        if payment is None and result.players:
            return  # unpaid or unpersisted: client keeps the pending state
        if room_code not in self._runtimes:
            return
        totals: dict[str, int] = {}
        capped: dict[str, bool] = {}
        all_rewards = (list(payment.rewards) if payment is not None else []) + guest_rewards
        for r in all_rewards:
            totals[str(r.player_id)] = totals.get(str(r.player_id), 0) + int(r.granted)
            capped[str(r.player_id)] = capped.get(str(r.player_id), False) or bool(r.capped)
        # Same frozen ranks/results (Req 9.12); only coins_granted is filled in.
        filled = {
            **frozen_payload,
            "players": [
                {
                    **row,
                    "coins_granted": totals.get(row["player_id"], 0),
                    "coins_capped": capped.get(row["player_id"], False),
                }
                for row in frozen_payload["players"]
            ],
        }
        await self._emit(room_code, "match_results", filled)


# ------------------------------------------------------------------ adapters


def rank_match(match: Match) -> list[ranking.RankedPlayer]:
    """Ranking of a closed timed Match, computed by ``close_timed_match`` (Req 43.10, 43.11)."""
    return list(match.ranking)


def _player_correct_chars(match: Match, pid: str) -> int:
    p = match.players[pid]
    if p.status == "DNF" and p.dnf_correct_chars is not None:
        return p.dnf_correct_chars  # frozen at the DNF instant (Req 43.11)
    return typing_engine.resolve_prefix(p.typing, match.passage_text)


def _effective_match_duration(match: Match, now: Optional[float]) -> float:
    configured = float(match.duration_seconds or 0)
    if now is not None and match.start_time is not None:
        elapsed = max(0.0, now - match.start_time)
        return min(configured, elapsed) if configured > 0 else elapsed
    return configured


def _player_net_wpm(match: Match, pid: str, duration: float) -> float:
    p = match.players[pid]
    if p.status == "DNF" and p.dnf_wpm is not None:
        return p.dnf_wpm
    return average_held_wpm(match, p, duration)


def build_closed_result(
    match: Match,
    ranked: Sequence[ranking.RankedPlayer],
    last_accept: dict[str, float],
    now: float,
    closed_at: datetime,
) -> TimedClosedMatchResult:
    """Map the closed timed Match to the economy dataclasses (exact integer counts)."""
    started_at = closed_at - timedelta(seconds=max(0.0, now - (match.start_time or now)))
    effective_duration = _effective_match_duration(match, now)
    has_dnf = any(r.result == "DNF" for r in ranked)
    players = []
    guest_players = []
    for r in ranked:
        if is_bot_id(r.player_id):  # a bot is not a DB player: only the broadcast carries its row
            continue
        p = match.players[r.player_id]
        player_wpm = _player_net_wpm(match, r.player_id, effective_duration)
        if is_guest_id(r.player_id):  # a guest is in-memory only: rewarded there, never persisted
            guest_players.append(TimedPlayerMatchResult(
                player_id=r.player_id,  # type: ignore[arg-type]  # "guest-<uuid>" string
                rank=r.rank,
                result=r.result,
                correct_chars=_player_correct_chars(match, r.player_id),
                counted_correct=p.typing.counted_correct,
                counted_total=p.typing.counted_total,
                present_at_start=p.present_at_start,
                elapsed_typing_seconds=last_accept.get(r.player_id),
                net_wpm=player_wpm,
            ))
            continue
        players.append(TimedPlayerMatchResult(
            player_id=UUID(r.player_id),
            rank=r.rank,
            result=r.result,
            correct_chars=_player_correct_chars(match, r.player_id),
            counted_correct=p.typing.counted_correct,
            counted_total=p.typing.counted_total,
            present_at_start=p.present_at_start,
            elapsed_typing_seconds=last_accept.get(r.player_id),
            net_wpm=player_wpm,
        ))
    return TimedClosedMatchResult(
        match_id=UUID(match.match_id),
        room_code=match.room_code,
        passage_ids=list(match.passage_ids) or [match.passage_id],
        # A bot winner is stored as no winner (the human then earns no win reward).
        winner_id=(
            UUID(match.winner_id)
            if match.winner_id and not is_bot_id(match.winner_id) and not is_guest_id(match.winner_id)
            else None
        ),
        guest_players=guest_players,
        guest_winner_id=match.winner_id if is_guest_id(match.winner_id) else None,
        started_at=started_at,
        closed_at=closed_at,
        duration_seconds=int(match.duration_seconds or 0),
        stream_length=len(match.passage_text),
        players=players,
        mode=getattr(match, "mode", "MULTIPLAYER"),
        ai_difficulty=getattr(match, "ai_difficulty", None),
        has_dnf=has_dnf,
    )


def results_payload(
    match: Match,
    ranked: Sequence[ranking.RankedPlayer],
    last_accept: dict[str, float],
    now: Optional[float] = None,
) -> dict[str, Any]:
    n = len(match.passage_text)
    duration = _effective_match_duration(match, now)
    rows = []
    for r in ranked:
        p = match.players[r.player_id]
        bot = is_bot_id(r.player_id)
        chars = _player_correct_chars(match, r.player_id)
        score = _player_net_wpm(match, r.player_id, duration)
        rows.append({
            "player_id": r.player_id,
            "rank": r.rank,
            "result": r.result,
            "wpm": score,
            "score": score,
            "correct_chars": chars,
            "accuracy": typing_engine.accuracy_percent(p.typing.counted_correct, p.typing.counted_total),
            "progress": typing_engine.progress_percent(chars, n),
            "coins_granted": 0 if bot else None,  # known only after background payment
            "coins_capped": False if bot else None,  # likewise (Req 31.13)
            "is_bot": bot,
            "is_guest": is_guest_id(r.player_id),
        })
    return {
        "match_id": match.match_id,
        "winner_id": match.winner_id,
        "match_duration_seconds": match.duration_seconds,
        "mode": getattr(match, "mode", "MULTIPLAYER"),
        "ai_difficulty": getattr(match, "ai_difficulty", None),
        "players": rows,
    }
