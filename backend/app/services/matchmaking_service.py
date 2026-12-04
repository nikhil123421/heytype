"""Matchmaking service: in-memory FIFO queue orchestration (Requirement 42).

One ``asyncio.Lock`` guards every queue operation. Nothing under the lock awaits a
Room worker, so a worker handler may call back into this service safely.

Errors (``RoomError`` subclasses with a stable ``code``): ``already_in_room``
(``room_code`` attribute), ``rate_limited``. ``already_searching`` is raised by
``RoomService.create_room`` / ``join_room`` through the hook installed here.

Events (via the notifier, ``room_code=""``, recipients = Player ids):
``match_search_status`` ``{status, searching_since_ms, server_time_ms, reason}``.
``match_found`` is emitted by ``RoomService.create_matchmade_room``.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any, Awaitable, Callable, Optional

from app.config import GameConfig
from app.domain.matchmaking import MatchmakingQueue, QueueEntry
from app.domain.rate_limit import FixedWindowCounterState, try_increment
from app.domain.room import AlreadyInRoom
from app.services.match_service import Notifier, null_notifier
from app.services.room_service import RateLimited, RoomService

logger = logging.getLogger("hextype.matchmaking")


def _default_epoch_ms(t: float) -> int:
    return int((time.time() + (t - time.monotonic())) * 1000)


class MatchmakingService:
    def __init__(
        self,
        room_service: RoomService,
        config: GameConfig,
        notifier: Notifier = null_notifier,
        *,
        clock: Callable[[], float] = time.monotonic,
        to_epoch_ms: Callable[[float], int] = _default_epoch_ms,
        on_paired: Optional[Callable[[str, list[str]], Awaitable[None]]] = None,
        on_dissolved: Optional[Callable[[str, str], Awaitable[None]]] = None,
    ) -> None:
        self._on_paired = on_paired
        self._on_dissolved = on_dissolved
        self._rs = room_service
        self._config = config
        self._notify = notifier
        self._clock = clock
        self._to_ms = to_epoch_ms
        self._queue = MatchmakingQueue()
        self._lock = asyncio.Lock()
        self._sids: dict[str, Optional[str]] = {}
        self._event_limits: dict[str, FixedWindowCounterState] = {}
        self._paired: dict[str, tuple[QueueEntry, QueueEntry]] = {}
        room_service.set_matchmaking_hooks(
            is_searching=self.is_searching,
            on_aborted=self._on_match_found_aborted,
            on_delay_elapsed=lambda code: self._paired.pop(code, None) and None,
        )

    # -------------------------------------------------------------- queries

    def is_searching(self, player_id: str) -> bool:
        return self._queue.contains(player_id)

    def queue_size(self) -> int:
        return len(self._queue)

    # --------------------------------------------------------------- public

    async def find_match(
        self,
        player_id: str,
        username: str,
        sid: Optional[str] = None,
        loadout: Optional[tuple[str, ...]] = None,
    ) -> dict[str, Any]:
        """Req 42.1-42.4, 42.10, 42.20. Idempotent for a searching Player."""
        async with self._lock:
            self._check_rate(player_id)
            code = self._rs.registry.room_code_of(player_id)
            if code is not None:
                raise AlreadyInRoom(code)
            existing = self._queue.get(player_id)
            if existing is not None:
                return self._ack("SEARCHING", existing)
            now = self._clock()
            entry = self._queue.enqueue(player_id, username, now, self._to_ms(now), loadout)
            self._sids[player_id] = sid
            logger.info("matchmaking_join player=%s queue=%d", player_id, len(self._queue))
            await self._emit_status(player_id, "SEARCHING", entry)
            await self._pair_available()
            return self._ack("SEARCHING", entry)

    async def cancel_match_search(self, player_id: str) -> dict[str, Any]:
        """Req 42.7, 42.8. Idempotent."""
        async with self._lock:
            self._check_rate(player_id)
            entry = self._queue.cancel(player_id)
            self._sids.pop(player_id, None)
            if entry is not None:
                logger.info("matchmaking_cancel player=%s queue=%d", player_id, len(self._queue))
                await self._emit_status(player_id, "IDLE", None, "cancelled")
            return {"ok": True, "status": "IDLE"}

    async def remove_on_disconnect(self, player_id: str) -> bool:
        """Req 42.9: drop the entry at once, no grace period, no notification."""
        async with self._lock:
            entry = self._queue.cancel(player_id)
            self._sids.pop(player_id, None)
            if entry is not None:
                logger.info("matchmaking_disconnect_removed player=%s queue=%d", player_id, len(self._queue))
            return entry is not None

    # -------------------------------------------------------------- helpers

    def _check_rate(self, player_id: str) -> None:
        now = self._clock()
        ok, st = try_increment(
            self._event_limits.get(player_id) or FixedWindowCounterState(now),
            now,
            self._config["matchmaking_event_window_seconds"],
            self._config["matchmaking_event_limit"],
        )
        self._event_limits[player_id] = st
        if not ok:
            raise RateLimited()

    def evict_expired_limits(self) -> int:
        now = self._clock()
        window = self._config["matchmaking_event_window_seconds"]
        stale = [k for k, s in self._event_limits.items() if now >= s.window_start + window]
        for k in stale:
            del self._event_limits[k]
        return len(stale)

    def _ack(self, status: str, entry: Optional[QueueEntry]) -> dict[str, Any]:
        return {
            "ok": True,
            "status": status,
            "searching_since_ms": entry.enqueued_wall_ms if entry else None,
            "server_time_ms": self._to_ms(self._clock()),
        }

    async def _emit_status(
        self, player_id: str, status: str, entry: Optional[QueueEntry], reason: Optional[str] = None
    ) -> None:
        payload = {
            "status": status,
            "searching_since_ms": entry.enqueued_wall_ms if entry else None,
            "server_time_ms": self._to_ms(self._clock()),
            "reason": reason,
        }
        try:
            await self._notify("", "match_search_status", payload, [player_id])
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("notifier failed for match_search_status")

    async def _pair_available(self) -> None:
        """Pair the two earliest entries while at least two exist (lock held)."""
        while True:
            pair = self._queue.pop_pair()
            if pair is None:
                return
            a, b = pair
            try:
                await self._rs.create_matchmade_room(
                    (a.player_id, a.username, self._sids.get(a.player_id), a.loadout),
                    (b.player_id, b.username, self._sids.get(b.player_id), b.loadout),
                )
            except Exception:
                logger.exception("matchmade room creation failed; re-queueing %s, %s", a.player_id, b.player_id)
                self._queue.reinsert_by_enqueue_time(a)
                self._queue.reinsert_by_enqueue_time(b)
                return
            room_code = self._rs.registry.room_code_of(a.player_id) or ""
            self._paired[room_code] = (a, b)
            if self._on_paired is not None:
                try:
                    await self._on_paired(room_code, [a.player_id, b.player_id])
                except asyncio.CancelledError:
                    raise
                except Exception:
                    logger.exception("on_paired hook failed")
            logger.info("matchmaking_pair room=%s players=%s,%s", room_code, a.player_id, b.player_id)

    async def _on_match_found_aborted(self, room_code: str, remaining_player_id: str) -> None:
        """Req 42.14: re-queue the remaining Player at the original position."""
        if self._on_dissolved is not None:
            try:
                await self._on_dissolved(room_code, remaining_player_id)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("on_dissolved hook failed")
        async with self._lock:
            pair = self._paired.pop(room_code, None)
            if pair is None:
                return
            entry = next((e for e in pair if e.player_id == remaining_player_id), None)
            if entry is None or self._rs.registry.room_code_of(entry.player_id) is not None:
                return
            self._queue.reinsert_by_enqueue_time(entry)
            logger.info("matchmaking_requeue player=%s room=%s queue=%d",
                        entry.player_id, room_code, len(self._queue))
            await self._emit_status(entry.player_id, "SEARCHING", entry, "opponent_left")
            await self._pair_available()
