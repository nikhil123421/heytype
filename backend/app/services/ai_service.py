"""vs-AI service: starts AI Rooms and runs the server-side bot.

The bot is an asyncio task per Room. It plays through exactly the same per-Room queue
and typing pipeline as a human: keystrokes go through ``MatchService.submit_keystroke``
and curses through ``PowerService.activate`` (the only difference: no inventory
deduction for the bot, see ``PowerService``). It reads its own Typed_Buffer to decide
the next key, so effects such as Backspace Ban, Double Tap or Phantom Fingers hurt it
the same way they hurt a human.

The bot is seeded per match from ``secrets`` so its timing and typos are unpredictable.
The task ends by itself when the Room leaves the registry (human left, Room destroyed)
and between matches it only polls for the next RACING Match (rematch).
"""

from __future__ import annotations

import asyncio
import logging
import random
import secrets
import time
import uuid
from typing import Any, Awaitable, Callable, Optional

from app.config import OFFENSIVE_POWERS
from app.domain import ai, typing_engine
from app.domain.match import Match, MatchState
from app.domain.power_engine import ActivationRequest
from app.domain.room import Room, RoomState
from app.services.match_service import (
    KeystrokeRequest,
    MatchService,
    RoomNotRegistered,
    RoomWorkerStopped,
)

logger = logging.getLogger("hextype.ai")

START_DELAY_SECONDS = 0.35  # lets the client get the ack and its listeners ready
IDLE_POLL_SECONDS = 0.1
MAX_LAG_SECONDS = 0.5  # never burst to catch up more than this


class AiService:
    def __init__(
        self,
        room_service: Any,
        match_service: MatchService,
        power_service: Any,
        *,
        on_room_created: Optional[Callable[[str, list[str]], Awaitable[None]]] = None,
        on_progress: Optional[Callable[[str], None]] = None,
        start_delay: float = START_DELAY_SECONDS,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], Awaitable[Any]] = asyncio.sleep,
    ) -> None:
        self._rs = room_service
        self._ms = match_service
        self._ps = power_service
        self._on_room_created = on_room_created
        self._on_progress = on_progress
        self._start_delay = start_delay
        self._clock = clock
        self._sleep = sleep
        self._tasks: dict[str, "asyncio.Task[None]"] = {}
        self._starters: set["asyncio.Task[None]"] = set()

    # ------------------------------------------------------------- public

    async def start_ai_match(
        self,
        player_id: str,
        username: str,
        sid: Optional[str],
        difficulty: str,
        loadout: Optional[list[str]] = None,
    ) -> dict[str, Any]:
        """Create the AI Room and schedule its Countdown. Raises ``RoomError``."""
        view = await self._rs.create_ai_room(player_id, username, sid, difficulty, loadout)
        code = view["room_code"]
        if self._on_room_created is not None:
            await self._on_room_created(code, [player_id])  # channel joins the Socket.IO room
        room = self._rs.registry.rooms[code]
        bot_id = next(pid for pid, m in room.members.items() if m.is_bot)
        task = asyncio.get_running_loop().create_task(
            self._bot_loop(code, room, bot_id, ai.PROFILES[difficulty]), name=f"bot-{code}"
        )
        self._tasks[code] = task
        task.add_done_callback(lambda t, c=code: self._tasks.pop(c, None) if self._tasks.get(c) is t else None)
        starter = asyncio.get_running_loop().create_task(self._delayed_start(code))
        self._starters.add(starter)
        starter.add_done_callback(self._starters.discard)
        return view

    async def shutdown(self) -> None:
        tasks = list(self._tasks.values()) + list(self._starters)
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self._tasks.clear()
        self._starters.clear()

    # ------------------------------------------------------------ internal

    async def _delayed_start(self, code: str) -> None:
        try:
            await self._sleep(self._start_delay)
            await self._rs.start_ai_countdown(code)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # room destroyed meanwhile
            logger.debug("AI countdown start for %s dropped: %s", code, type(exc).__name__)

    def _alive(self, code: str, room: Room) -> bool:
        return self._rs.registry.rooms.get(code) is room and self._ms.has_room(code)

    async def _bot_loop(self, code: str, room: Room, bot_id: str, profile: ai.BotProfile) -> None:
        handled: Optional[str] = None
        try:
            while self._alive(code, room):
                match = room.current_match
                if (
                    match is not None
                    and room.state is RoomState.RACING
                    and match.match_id != handled
                    and bot_id in match.players
                ):
                    handled = match.match_id
                    await self._play_match(code, room, match, bot_id, profile)
                else:
                    await self._sleep(IDLE_POLL_SECONDS)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("bot loop for room %s failed", code)

    def _racing(self, room: Room, match: Match) -> bool:
        return room.current_match is match and match.state is MatchState.RACING

    async def _play_match(
        self, code: str, room: Room, match: Match, bot_id: str, profile: ai.BotProfile
    ) -> None:
        rng = random.Random(secrets.randbits(64))  # unpredictable, per match
        passage = match.passage_text
        now = self._clock()
        next_key_at = now + ai.next_keystroke_delay(profile, rng)
        curse_delay = ai.next_curse_delay(profile, rng)
        next_cast_at = None if curse_delay is None else now + curse_delay
        human_ids = [p for p in match.players if p != bot_id]

        while self._alive(code, room) and self._racing(room, match):
            now = self._clock()
            wait = min(next_key_at, next_cast_at if next_cast_at is not None else next_key_at) - now
            if wait > 0:
                await self._sleep(wait)
                continue
            mp = match.players.get(bot_id)
            if mp is None or mp.status != "ACTIVE":
                return
            if next_cast_at is not None and now >= next_cast_at:
                await self._cast(code, match, bot_id, human_ids, rng)
                next_cast_at = self._clock() + (ai.next_curse_delay(profile, rng) or 0.0)
                continue
            t = mp.typing
            key = ai.choose_key(
                passage, len(t.typed_buffer),
                typing_engine.resolve_prefix(t, passage, mp.shifted_positions),
                t.armed_character, mp.shifted_positions, rng, profile.typo_rate,
            )
            if key is not None:
                try:
                    res = await self._ms.submit_keystroke(
                        code,
                        KeystrokeRequest(
                            bot_id, match.match_id, f"bot-{t.last_consumed_sequence + 1}",
                            t.last_consumed_sequence + 1, key,
                        ),
                    )
                except (RoomNotRegistered, RoomWorkerStopped):
                    return
                if self._on_progress is not None and "outcome" in res:
                    self._on_progress(code)
            next_key_at += ai.next_keystroke_delay(profile, rng)
            now = self._clock()
            if next_key_at < now - MAX_LAG_SECONDS:
                next_key_at = now

    async def _cast(
        self, code: str, match: Match, bot_id: str, targets: list[str], rng: random.Random
    ) -> None:
        """One random offensive Power from the bot's loadout, at the human; the normal
        validation (cooldown, already active, Ward, ...) decides the outcome."""
        loadout = [p for p in match.loadout_snapshots.get(bot_id, ()) if p in OFFENSIVE_POWERS]
        if not loadout or not targets:
            return
        request = ActivationRequest(
            match_id=match.match_id,
            activation_request_id=f"bot-{uuid.uuid4()}",
            power=rng.choice(loadout),
            target_player_id=targets[0],
        )
        try:
            await self._ps.activate(code, bot_id, request)
        except (RoomNotRegistered, RoomWorkerStopped):
            return
        except Exception:
            logger.exception("bot activation failed in room %s", code)
