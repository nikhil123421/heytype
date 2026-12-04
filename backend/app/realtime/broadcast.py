"""Per-recipient broadcast views and the progress throttle (no Socket.IO here).

Requirements 5.1, 12.3, 33.4. Builders are pure: they take domain objects and
return JSON-serialisable dicts. Only the recipient's OWN Typed_Buffer is ever
emitted (``own_state_view``); no builder emits Player_Tokens, token hashes or
socket ids. Progress/WPM/Accuracy are rounded to one decimal for display.
"""

from __future__ import annotations

import asyncio
import time
from typing import Any, Awaitable, Callable, Mapping, Optional, Sequence

from app.domain import typing_engine
from app.domain.ai import is_bot_id
from app.services.guest_store import is_guest_id
from app.domain.match import Match, MatchPlayerState
from app.domain.power_engine import IRON_WILL, Effect, Ward
from app.domain.room import Room
from app.domain.typing_engine import correct_prefix_length, encode_buffer

PROGRESS_MIN_INTERVAL = 0.1  # Req 12.3: at most every 100 ms
PROGRESS_MAX_DELAY = 0.5  # Req 12.3: within 500 ms of a change

ToEpochMs = Callable[[float], int]


# ------------------------------------------------------------------ rooms


def member_view(room: Room, player_id: str) -> dict[str, Any]:
    m = room.members[player_id]
    return {
        "player_id": m.player_id,
        "username": m.username,
        "ready": m.ready,
        "host": m.player_id == room.host_id,
        "connected": m.sid is not None,
        "is_bot": bool(getattr(m, "is_bot", False)),
        "is_guest": is_guest_id(m.player_id),
    }


def members_view(room: Room) -> list[dict[str, Any]]:
    """Members in join order (Req 5.1: Username, Ready, Host, connection)."""
    ordered = sorted(room.members.values(), key=lambda m: m.joined_at)
    return [member_view(room, m.player_id) for m in ordered]


def room_state_view(room: Room) -> dict[str, Any]:
    """``room_state`` payload; identical for every recipient (Req 5.1)."""
    match = room.current_match
    return {
        "room_code": room.room_code,
        "room_state": room.state.value,
        "members": members_view(room),
        "current_match_id": match.match_id if match is not None else None,
        "matchmade": bool(getattr(room, "matchmade", False)),
        "mode": getattr(room, "mode", "MULTIPLAYER"),
        "ai_difficulty": getattr(room, "ai_difficulty", None),
    }


def room_returned_to_lobby_view(room: Room) -> dict[str, Any]:
    return {"room_code": room.room_code, "members": members_view(room)}


# ------------------------------------------------------------ match state


def player_progress_view(
    match: Match,
    player_id: str,
    now: float,
    room: Optional[Room] = None,
) -> dict[str, Any]:
    """Public per-player entry of ``progress_update`` (no buffer contents)."""
    p = match.players[player_id]
    passage = match.passage_text
    if p.status == "DNF" and p.dnf_correct_chars is not None:
        prefix = p.dnf_correct_chars  # snapshot at the DNF instant (Req 43.11)
    else:
        prefix = typing_engine.resolve_prefix(p.typing, passage)
    if match.start_time is not None:
        elapsed = max(0.0, now - match.start_time)
        if match.duration_seconds:
            elapsed = min(elapsed, float(match.duration_seconds))
    else:
        elapsed = 0.0
    if p.status == "DNF" and p.dnf_wpm is not None:
        wpm_val = p.dnf_wpm
    else:
        wpm_val = typing_engine.buffer_net_wpm(
            p.typing.typed_buffer, passage, elapsed, p.shifted_positions
        )
    view: dict[str, Any] = {
        "player_id": player_id,
        "correct_chars": prefix,
        "progress": typing_engine.progress_percent(prefix, len(passage)),
        "wpm": wpm_val,
        "accuracy": typing_engine.accuracy_percent(
            p.typing.counted_correct, p.typing.counted_total
        ),
        "status": p.status,
        "is_bot": is_bot_id(player_id),
        "is_guest": is_guest_id(player_id),
    }
    if room is not None and player_id in room.members:
        view["connected"] = room.members[player_id].sid is not None
    return view


def progress_update_view(
    match: Match, now: float, room: Optional[Room] = None
) -> dict[str, Any]:
    """``progress_update`` payload; the same for all recipients."""
    return {
        "players": [
            player_progress_view(match, pid, now, room) for pid in match.players
        ]
    }


def own_state_view(match: Match, recipient_id: str) -> dict[str, Any]:
    """The recipient's private state: only their own Typed_Buffer (Req 33.4)."""
    p: MatchPlayerState = match.players[recipient_id]
    t = p.typing
    return {
        "typed_buffer": encode_buffer(t.typed_buffer),
        "correct_prefix_len": typing_engine.resolve_prefix(t, match.passage_text),
        "armed_character": t.armed_character,
        "last_consumed_sequence": t.last_consumed_sequence,
    }


def effect_view(effect: Effect, to_epoch_ms: ToEpochMs) -> dict[str, Any]:
    return {
        "power": effect.power,
        "caster_id": effect.caster_id,
        "target_id": effect.target_id,
        "start_time": to_epoch_ms(effect.start),
        "expiry_time": to_epoch_ms(effect.expiry),
    }


def active_effects_view(
    match: Match, now: float, to_epoch_ms: ToEpochMs, with_remaining: bool = False
) -> list[dict[str, Any]]:
    """All Effects still active at ``now`` (public: who cursed whom).

    ``with_remaining`` adds ``remaining_seconds`` (Req 17.7, 45.32).
    """
    out = []
    for p in match.players.values():
        for e in p.active_effects:
            if e.start <= now < e.expiry:
                view = effect_view(e, to_epoch_ms)
                if with_remaining:
                    view["remaining_seconds"] = round(e.expiry - now, 3)
                out.append(view)
    return out


def ward_view(ward: Optional[Ward], now: float, to_epoch_ms: ToEpochMs) -> Optional[dict[str, Any]]:
    """The Player's own active Ward, or None (Req 45.32)."""
    if ward is None or ward.consumed or not (ward.start <= now < ward.expiry):
        return None
    return {
        "power": IRON_WILL,
        "caster_id": ward.caster_id,
        "start_time": to_epoch_ms(ward.start),
        "expiry_time": to_epoch_ms(ward.expiry),
        "remaining_seconds": round(ward.expiry - now, 3),
    }


def ward_ended_view(ward: Ward, reason: str) -> dict[str, Any]:
    """Payload of ``ward_ended`` (sent to the warded Player only)."""
    return {"power": IRON_WILL, "caster_id": ward.caster_id, "reason": reason}


def loadout_snapshot_view(match: Match, player_id: str) -> dict[str, Any]:
    """Payload of ``loadout_snapshot``: the recipient's own Loadout_Snapshot only (Req 45.9)."""
    return {
        "match_id": match.match_id,
        "loadout_snapshot": list(match.loadout_snapshots.get(player_id, ())),
    }


def _deadline_ms(match: Match, to_epoch_ms: ToEpochMs) -> Optional[int]:
    if match.max_duration_deadline is not None:
        return to_epoch_ms(match.max_duration_deadline)
    return None


def _duration_s(match: Match) -> Optional[int]:
    return int(match.duration_seconds) if match.duration_seconds else None


def match_state_for_recipient(
    room: Room,
    match: Match,
    recipient_id: str,
    now: float,
    to_epoch_ms: ToEpochMs,
) -> dict[str, Any]:
    """Full snapshot for one recipient (reconnect / resync): public state for
    everyone plus the recipient's own buffer only."""
    return {
        "room_code": room.room_code,
        "room_state": room.state.value,
        "match_id": match.match_id,
        "match_state": match.state.value,
        "mode": getattr(match, "mode", "MULTIPLAYER"),
        "ai_difficulty": getattr(match, "ai_difficulty", None),
        "passage_text": match.passage_text,
        "start_time": to_epoch_ms(match.start_time) if match.start_time is not None else None,
        "deadline_time": _deadline_ms(match, to_epoch_ms),
        "match_duration_seconds": _duration_s(match),
        "members": members_view(room),
        "players": progress_update_view(match, now, room)["players"],
        "effects": active_effects_view(match, now, to_epoch_ms, with_remaining=True),
        "you": own_state_view(match, recipient_id),
        # Private to the recipient (Req 45.32, 45.37).
        "shifted_positions": sorted(match.players[recipient_id].shifted_positions),
        "ward": ward_view(match.players[recipient_id].ward, now, to_epoch_ms),
        "loadout_snapshot": list(match.loadout_snapshots.get(recipient_id, ())),
    }


# ---------------------------------------------------------- simple events


def match_countdown_view(
    match: Match,
    server_time_ms: int,
    to_epoch_ms: ToEpochMs,
    duration_seconds: Optional[float] = None,
) -> dict[str, Any]:
    """``match_countdown``: ``passage_text`` carries the whole Text_Stream (Req 43.4)."""
    deadline = match.countdown_deadline
    duration = _duration_s(match)
    if duration is None and duration_seconds:
        duration = int(duration_seconds)
    return {
        "match_id": match.match_id,
        "passage_text": match.passage_text,
        "countdown_deadline": to_epoch_ms(deadline) if deadline is not None else None,
        "server_time": server_time_ms,
        "match_duration_seconds": duration,
        "mode": getattr(match, "mode", "MULTIPLAYER"),
        "ai_difficulty": getattr(match, "ai_difficulty", None),
    }


def match_started_view(match: Match, to_epoch_ms: ToEpochMs) -> dict[str, Any]:
    return {
        "match_id": match.match_id,
        "start_time": to_epoch_ms(match.start_time) if match.start_time is not None else None,
        "deadline_time": _deadline_ms(match, to_epoch_ms),
    }


def countdown_cancelled_view(reason: str) -> dict[str, Any]:
    return {"reason": reason}


def winner_declared_view(player_id: str) -> dict[str, Any]:
    return {"player_id": player_id}


def effect_event_view(effect: Effect, to_epoch_ms: ToEpochMs) -> dict[str, Any]:
    """Payload of ``effect_started`` and ``effect_expired``."""
    return effect_view(effect, to_epoch_ms)


def player_connection_view(player_id: str) -> dict[str, Any]:
    """Payload of ``player_disconnected`` / ``player_reconnected``."""
    return {"player_id": player_id}


def match_results_view(
    match_id: str,
    winner_id: Optional[str],
    rows: Sequence[Mapping[str, Any]],
) -> dict[str, Any]:
    """``match_results``; rows carry rank/result/wpm/accuracy/coins only."""
    keys = ("player_id", "rank", "result", "wpm", "score", "correct_chars", "accuracy",
            "progress", "coins_granted", "coins_capped", "is_bot", "is_guest")
    return {
        "match_id": match_id,
        "winner_id": winner_id,
        "players": [{k: r[k] for k in keys if k in r} for r in rows],
    }


# -------------------------------------------------------- progress throttle


class ProgressThrottle:
    """Pure send/coalesce decision logic (no asyncio, no clock reads).

    A change is sent immediately if at least ``min_interval`` has passed since
    the previous send, otherwise at ``last_sent + min_interval``. Because
    ``min_interval`` < 500 ms, the final change is always flushed in time.
    """

    def __init__(self, min_interval: float = PROGRESS_MIN_INTERVAL) -> None:
        self.min_interval = min_interval
        self.last_sent: Optional[float] = None
        self.dirty = False

    def mark_changed(self) -> None:
        self.dirty = True

    def due_at(self, now: float) -> Optional[float]:
        """Time the pending change should be sent; None if nothing pending."""
        if not self.dirty:
            return None
        if self.last_sent is None:
            return now
        return max(now, self.last_sent + self.min_interval)

    def should_send(self, now: float) -> bool:
        due = self.due_at(now)
        return due is not None and due <= now

    def mark_sent(self, now: float) -> None:
        self.last_sent = now
        self.dirty = False


class ProgressBroadcaster:
    """Per-Room asyncio scheduling around ``ProgressThrottle``.

    ``send`` is called with no arguments and must build the payload from the
    LATEST state at call time, so coalesced changes send current values.
    """

    def __init__(
        self,
        send: Callable[[], Awaitable[None]],
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
        min_interval: float = PROGRESS_MIN_INTERVAL,
    ) -> None:
        self._send = send
        self._clock = clock
        self._sleep = sleep
        self.throttle = ProgressThrottle(min_interval)
        self._task: Optional["asyncio.Task[None]"] = None

    def notify_change(self) -> None:
        """Record a progress change and make sure a flush is scheduled."""
        self.throttle.mark_changed()
        if self._task is None or self._task.done():
            self._task = asyncio.get_running_loop().create_task(self._run())

    async def _run(self) -> None:
        while self.throttle.dirty:
            now = self._clock()
            due = self.throttle.due_at(now)
            if due is not None and due > now:
                await self._sleep(due - now)
                continue
            self.throttle.mark_sent(now)
            await self._send()

    async def wait_idle(self) -> None:
        task = self._task
        if task is not None:
            await task

    async def close(self) -> None:
        if self._task is not None and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
