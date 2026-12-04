"""Room domain model, membership rules and lifecycle (pure, no I/O, no clock reads).

Randomness (passage selection, room codes, match ids) is injected.
"""

from __future__ import annotations

import random
import secrets
import uuid
from dataclasses import dataclass, field
from enum import Enum
from typing import Callable, Collection, Mapping, Optional, Sequence

from app.config import POWERS
from app.domain import ids, text_stream
from app.domain.errors import DomainError, IllegalTransition
from app.domain.match import (
    Match,
    MatchId,
    MatchPlayerState,
    MatchState,
    PlayerId,
    cancel_match,
    close_timed_match,
    mark_dnf,
    start_racing,
)

MIN_MEMBERS = 2
MAX_MEMBERS = 4
DEFAULT_COUNTDOWN_SECONDS = 3.0


class RoomState(str, Enum):
    LOBBY = "LOBBY"
    COUNTDOWN = "COUNTDOWN"
    RACING = "RACING"
    FINISHED = "FINISHED"


# Only legal Room_State transitions (Glossary, Req 7.7).
ROOM_TRANSITIONS: frozenset[tuple[RoomState, RoomState]] = frozenset(
    {
        (RoomState.LOBBY, RoomState.COUNTDOWN),
        (RoomState.COUNTDOWN, RoomState.LOBBY),
        (RoomState.COUNTDOWN, RoomState.RACING),
        (RoomState.RACING, RoomState.FINISHED),
        (RoomState.FINISHED, RoomState.LOBBY),
    }
)


# ---------------------------------------------------------------- errors


class RoomError(DomainError):
    """Base class for room errors; ``code`` is a stable machine-readable key."""

    code = "room_error"
    message = "room error"

    def __init__(self, message: Optional[str] = None) -> None:
        super().__init__(message or self.message)


class RoomNotFound(RoomError):
    code = "room_not_found"
    message = "room not found"


class RoomFull(RoomError):
    code = "room_full"
    message = "room full"


class MatchInProgress(RoomError):
    code = "match_in_progress"
    message = "match in progress"


class AlreadyInRoom(RoomError):
    code = "already_in_room"
    message = "already in a room"

    def __init__(self, room_code: str) -> None:
        super().__init__(f"already in room {room_code}")
        self.room_code = room_code


class AlreadySearching(RoomError):
    code = "already_searching"
    message = "already searching for a match"


class NotAMember(RoomError):
    code = "not_a_member"
    message = "not a member of this room"


class InvalidRoomState(RoomError):
    code = "invalid_room_state"
    message = "operation not allowed in the current room state"


class CannotStartCountdown(RoomError):
    code = "cannot_start_countdown"
    message = "countdown requires 2 to 4 members, all Ready, in LOBBY"


class LoadoutInvalid(RoomError):
    """Req 45.7: too many entries, a duplicate, an unknown Power or an unowned Power."""

    code = "LOADOUT_INVALID"
    message = "loadout must hold at most 4 distinct Powers that you own"


class NotInLobby(RoomError):
    """Req 45.8: a Loadout was submitted while the Room is not in LOBBY."""

    code = "NOT_IN_LOBBY"
    message = "the loadout can only be changed in the lobby"


MAX_LOADOUT = 4


def validate_loadout(powers: object, inventory: Mapping[str, int]) -> list[str]:
    """Return the Loadout as a list or raise ``LoadoutInvalid`` (Req 45.6, 45.7)."""
    if not isinstance(powers, (list, tuple)) or len(powers) > MAX_LOADOUT:
        raise LoadoutInvalid()
    if len(set(powers)) != len(powers):
        raise LoadoutInvalid()
    for p in powers:
        if not isinstance(p, str) or p not in POWERS or inventory.get(p, 0) < 1:
            raise LoadoutInvalid()
    return list(powers)


def build_loadout_snapshot(
    stored: Sequence[str], inventory: Optional[Mapping[str, int]]
) -> tuple[str, ...]:
    """Loadout_Snapshot of one Player (Req 45.9).

    The stored Loadout without Powers of which the Player owns no charge; if that is empty,
    up to 4 owned Powers in Power Roster order. ``inventory`` None means the charges are
    unknown (database failure): the stored Loadout is kept as is (charges are re-checked at
    activation) and no auto-fill happens.
    """
    if inventory is None:
        return tuple(stored)
    kept = tuple(p for p in stored if inventory.get(p, 0) >= 1)
    if kept:
        return kept
    return tuple(p for p in POWERS if inventory.get(p, 0) >= 1)[:MAX_LOADOUT]


# ---------------------------------------------------------------- helpers


def validate_room_code(code: str) -> str:
    """Normalize a user-supplied code (case-insensitive); raise RoomNotFound if malformed."""
    if not isinstance(code, str):
        raise RoomNotFound()
    normalized = ids.normalize_room_code(code)
    if not ids.is_valid_room_code(normalized):
        raise RoomNotFound()
    return normalized


def select_passage(
    passages: Sequence[tuple[str, str]],
    previous_passage_id: Optional[str],
    rng: random.Random,
) -> tuple[str, str]:
    """Pick (passage_id, text) at random, excluding the previous one (Req 8.2)."""
    if not passages:
        raise ValueError("empty passage library")
    pool = [p for p in passages if p[0] != previous_passage_id]
    if not pool:  # only one passage exists
        pool = list(passages)
    return pool[rng.randrange(len(pool))]


# ---------------------------------------------------------------- models


@dataclass
class Member:
    player_id: PlayerId
    username: str
    sid: Optional[str] = None  # None while disconnected within grace period
    ready: bool = False
    joined_at: float = 0.0
    disconnect_grace_deadline: Optional[float] = None
    # Stored Loadout in submitted order (Req 45.6); Room-scoped, gone when the member leaves.
    loadout: list[str] = field(default_factory=list)
    is_bot: bool = False  # vs-AI mode: a server-side bot, not a DB player


@dataclass
class LeaveResult:
    removed: bool
    new_host_id: Optional[PlayerId] = None
    room_empty: bool = False
    countdown_cancelled: bool = False
    marked_dnf: bool = False


@dataclass
class Room:
    room_code: str
    host_id: PlayerId
    members: dict[PlayerId, Member] = field(default_factory=dict)
    state: RoomState = RoomState.LOBBY
    current_match: Optional[Match] = None
    closed_match_ids: set[MatchId] = field(default_factory=set)
    last_passage_id: Optional[str] = None
    created_at: float = 0.0
    last_active_at: float = 0.0
    next_room_queue_sequence: int = 0
    matchmade: bool = False  # created by public matchmaking (Req 42); not joinable by code
    match_found_pending: bool = False  # True during the Match_Found_Delay (Req 42.13, 42.14)
    mode: str = "MULTIPLAYER"  # "AI": private room with one bot, not joinable by code
    ai_difficulty: Optional[str] = None
    # The service attaches its asyncio queue/worker separately (not part of the pure model).

    # -- state machine
    def _transition(self, new_state: RoomState) -> None:
        if (self.state, new_state) not in ROOM_TRANSITIONS:
            raise IllegalTransition(self.state.value, new_state.value)
        self.state = new_state

    def _member(self, player_id: PlayerId) -> Member:
        try:
            return self.members[player_id]
        except KeyError:
            raise NotAMember() from None

    @property
    def is_empty(self) -> bool:
        return not self.members

    def classify_match_id(self, match_id: str) -> str:
        """'CURRENT', 'CLOSED' or 'UNKNOWN' (WRONG_MATCH) per the Glossary.

        A Closed_Match id stays CLOSED even if it was the Current_Match.
        """
        if match_id in self.closed_match_ids:
            return "CLOSED"
        if self.current_match is not None and self.current_match.match_id == match_id:
            return "CURRENT"
        return "UNKNOWN"

    # -- membership
    def add_member(self, player_id: PlayerId, username: str, now: float) -> Member:
        """Join gating (Req 4.1, 4.3, 4.4). State is checked before capacity."""
        if self.matchmade or self.mode == "AI":  # Req 42.15: same as an unknown code
            raise RoomNotFound()
        if player_id in self.members:
            raise AlreadyInRoom(self.room_code)
        if self.state is not RoomState.LOBBY:
            raise MatchInProgress()
        if len(self.members) >= MAX_MEMBERS:
            raise RoomFull()
        member = Member(player_id, username, ready=False, joined_at=now)
        self.members[player_id] = member
        self.last_active_at = now
        return member

    def _succeed_host(self, leaver: PlayerId) -> Optional[PlayerId]:
        if self.host_id != leaver or not self.members:
            return None
        self.host_id = min(self.members.values(), key=lambda m: m.joined_at).player_id
        return self.host_id

    def remove_member(self, player_id: PlayerId, now: float) -> LeaveResult:
        """Leave handling by state (Req 6.1-6.4, 7.5)."""
        member = self._member(player_id)
        result = LeaveResult(removed=True)
        if self.state is RoomState.COUNTDOWN:
            self.cancel_countdown(player_id)
            result.countdown_cancelled = True
        elif self.state is RoomState.RACING:
            match = self.current_match
            assert match is not None
            if match.players[player_id].status == "ACTIVE":
                mark_dnf(match, player_id, now)
                result.marked_dnf = True
        del self.members[member.player_id]
        self.last_active_at = now
        result.new_host_id = self._succeed_host(player_id)
        result.room_empty = self.is_empty
        return result

    # -- loadout
    def set_loadout(
        self, player_id: PlayerId, powers: object, inventory: Mapping[str, int]
    ) -> list[str]:
        """Store the Player's Loadout (Req 45.6-45.8); unchanged on any rejection."""
        member = self._member(player_id)
        if self.state is not RoomState.LOBBY:
            raise NotInLobby()
        member.loadout = validate_loadout(powers, inventory)
        return list(member.loadout)

    # -- ready
    def set_ready(self, player_id: PlayerId, ready: bool) -> bool:
        """Set only the caller's Ready flag (Req 5.2).

        Returns True if this cancelled a Countdown (Req 7.5). Marking Ready
        never starts a Countdown by itself; call ``start_countdown``.
        """
        member = self._member(player_id)
        if self.state is RoomState.LOBBY:
            member.ready = ready
            return False
        if self.state is RoomState.COUNTDOWN:
            if ready:
                member.ready = True
                return False
            self.cancel_countdown(player_id)
            return True
        raise InvalidRoomState()

    def can_start_countdown(self) -> bool:
        return (
            self.state is RoomState.LOBBY
            and MIN_MEMBERS <= len(self.members) <= MAX_MEMBERS
            and all(m.ready for m in self.members.values())
        )

    # -- countdown / match lifecycle
    def start_countdown(
        self,
        now: float,
        passages: Sequence[tuple[str, str]],
        rng: random.Random,
        countdown_seconds: float = DEFAULT_COUNTDOWN_SECONDS,
        new_match_id: Callable[[], str] = lambda: str(uuid.uuid4()),
        stream_min_length: Optional[int] = None,
        inventories: Optional[Mapping[PlayerId, Optional[Mapping[str, int]]]] = None,
    ) -> Match:
        """Create a Match in COUNTDOWN and set Current_Match (Req 7.1, 8.2).

        With ``stream_min_length`` the Match text is a Text_Stream of unique
        Passages (Req 43.2); without it a single Passage is selected.
        """
        if not self.can_start_countdown():
            raise CannotStartCountdown()
        passage_ids: list[str] = []
        if stream_min_length is not None:
            passage_ids, text = text_stream.build_text_stream(passages, rng, stream_min_length)
            passage_id = passage_ids[0]
        else:
            passage_id, text = select_passage(passages, self.last_passage_id, rng)
            passage_ids = [passage_id]
        match = Match(
            match_id=new_match_id(),
            room_code=self.room_code,
            passage_id=passage_id,
            passage_text=text,
            passage_ids=passage_ids,
            countdown_deadline=now + countdown_seconds,
            mode=self.mode,
            ai_difficulty=self.ai_difficulty,
            match_seed=secrets.randbits(64),  # Match_Seed, server-only (Req 45.31)
            players={
                pid: MatchPlayerState(joined_at=m.joined_at)
                for pid, m in self.members.items()
            },
            loadout_snapshots={  # fixed for the whole Match (Req 45.9)
                pid: build_loadout_snapshot(
                    m.loadout, None if inventories is None else inventories.get(pid, {})
                )
                for pid, m in self.members.items()
            },
        )
        self._transition(RoomState.COUNTDOWN)
        self.current_match = match
        self.last_passage_id = passage_id
        self.last_active_at = now
        return match

    def cancel_countdown(self, player_id: PlayerId) -> Match:
        """Member not Ready / leaves / loses channel in COUNTDOWN (Req 7.5).

        Match -> CANCELLED (recorded as closed), Room -> LOBBY, only that
        member's Ready flag is cleared.
        """
        if self.state is not RoomState.COUNTDOWN or self.current_match is None:
            raise InvalidRoomState()
        match = self.current_match
        cancel_match(match)
        self._transition(RoomState.LOBBY)
        self.closed_match_ids.add(match.match_id)
        self.current_match = None
        member = self.members.get(player_id)
        if member is not None:
            member.ready = False
        return match

    def begin_racing(
        self, now: float, duration: float = 120.0
    ) -> Match:
        """Countdown elapsed -> RACING with Start_Time (Req 7.3).

        Hook: the service resets sequences/Event_Ids and fills token buckets.
        """
        match = self.current_match
        if self.state is not RoomState.COUNTDOWN or match is None:
            raise InvalidRoomState()
        if match.countdown_deadline is not None and now < match.countdown_deadline:
            raise InvalidRoomState("countdown has not elapsed")
        self._transition(RoomState.RACING)
        start_racing(match, now, duration)
        self.last_active_at = now
        return match

    def close_current_match(
        self, disconnected: Collection[PlayerId] = (), now: Optional[float] = None
    ) -> Match:
        """RACING -> FINISHED; record the id as closed (Req 9.7, 9.12)."""
        match = self.current_match
        if self.state is not RoomState.RACING or match is None:
            raise InvalidRoomState()
        close_timed_match(match, disconnected, now)
        self._transition(RoomState.FINISHED)
        self.closed_match_ids.add(match.match_id)
        return match

    def return_to_lobby(self) -> None:
        """FINISHED -> LOBBY: clear Current_Match, everyone not Ready (Req 6.5)."""
        self._transition(RoomState.LOBBY)
        self.current_match = None
        for m in self.members.values():
            m.ready = False


# ---------------------------------------------------------------- registry


class RoomRegistry:
    """Rooms by code plus a player -> room index (one room per player)."""

    def __init__(
        self, code_generator: Callable[[], str] = ids.generate_room_code
    ) -> None:
        self._code_generator = code_generator
        self.rooms: dict[str, Room] = {}
        self._player_room: dict[PlayerId, str] = {}

    def room_code_of(self, player_id: PlayerId) -> Optional[str]:
        return self._player_room.get(player_id)

    def get(self, code: str) -> Room:
        room = self.rooms.get(validate_room_code(code))
        if room is None:
            raise RoomNotFound()
        return room

    def create_room(self, player_id: PlayerId, username: str, now: float) -> Room:
        """Req 3.1-3.3: unique code, caller becomes Host, one room per player."""
        current = self._player_room.get(player_id)
        if current is not None:
            raise AlreadyInRoom(current)
        for _ in range(1000):
            code = self._code_generator()
            if code not in self.rooms:
                break
        else:  # pragma: no cover
            raise RuntimeError("could not allocate a unique room code")
        room = Room(room_code=code, host_id=player_id, created_at=now, last_active_at=now)
        room.members[player_id] = Member(player_id, username, joined_at=now)
        self.rooms[code] = room
        self._player_room[player_id] = code
        return room

    def create_matchmade_room(
        self,
        first: tuple[PlayerId, str],
        second: tuple[PlayerId, str],
        now: float,
    ) -> Room:
        """Req 42.10: a LOBBY Room with exactly these 2 Players; ``first`` (earlier entry) is Host.

        Each argument is ``(player_id, username)``. Both are indexed to the Room.
        Sets ``matchmade`` and ``match_found_pending`` (cleared by the service when
        the Match_Found_Delay ends).
        """
        (pid_a, name_a), (pid_b, name_b) = first, second
        if pid_a == pid_b:
            raise ValueError("a matchmade room needs two distinct players")
        for pid in (pid_a, pid_b):
            current = self._player_room.get(pid)
            if current is not None:
                raise AlreadyInRoom(current)
        for _ in range(1000):
            code = self._code_generator()
            if code not in self.rooms:
                break
        else:  # pragma: no cover
            raise RuntimeError("could not allocate a unique room code")
        room = Room(
            room_code=code,
            host_id=pid_a,
            created_at=now,
            last_active_at=now,
            matchmade=True,
            match_found_pending=True,
        )
        room.members[pid_a] = Member(pid_a, name_a, joined_at=now)
        room.members[pid_b] = Member(pid_b, name_b, joined_at=now)
        self.rooms[code] = room
        self._player_room[pid_a] = code
        self._player_room[pid_b] = code
        return room

    def create_ai_room(
        self,
        player_id: PlayerId,
        username: str,
        difficulty: str,
        bot_id: PlayerId,
        bot_username: str,
        bot_loadout: Sequence[str],
        now: float,
    ) -> Room:
        """A private vs-AI Room: the human (Host) plus one bot Member, already Ready."""
        current = self._player_room.get(player_id)
        if current is not None:
            raise AlreadyInRoom(current)
        for _ in range(1000):
            code = self._code_generator()
            if code not in self.rooms:
                break
        else:  # pragma: no cover
            raise RuntimeError("could not allocate a unique room code")
        room = Room(
            room_code=code, host_id=player_id, created_at=now, last_active_at=now,
            mode="AI", ai_difficulty=difficulty,
        )
        room.members[player_id] = Member(player_id, username, joined_at=now)
        room.members[bot_id] = Member(
            bot_id, bot_username, sid="bot", ready=True, joined_at=now + 1e-6,
            loadout=list(bot_loadout), is_bot=True,
        )
        self.rooms[code] = room
        self._player_room[player_id] = code
        self._player_room[bot_id] = code
        return room

    def join_room(self, code: str, player_id: PlayerId, username: str, now: float) -> Room:
        """Req 4: format, existence, single-room, then state/capacity gating."""
        room = self.get(code)
        if room.matchmade or room.mode == "AI":  # checked first: codes cannot be probed (42.15)
            raise RoomNotFound()
        current = self._player_room.get(player_id)
        if current is not None:
            raise AlreadyInRoom(current)
        room.add_member(player_id, username, now)
        self._player_room[player_id] = room.room_code
        return room

    def leave_room(self, player_id: PlayerId, now: float) -> tuple[Room, LeaveResult]:
        """Remove the player; delete the Room if it is now empty (Req 6.3)."""
        code = self._player_room.get(player_id)
        if code is None:
            raise NotAMember()
        room = self.rooms[code]
        result = room.remove_member(player_id, now)
        del self._player_room[player_id]
        if result.room_empty:
            del self.rooms[code]
        return room, result

    def delete_room(self, code: str) -> None:
        """Delete a Room and release its members and code (e.g. idle cleanup, Req 3.4)."""
        room = self.rooms.pop(code, None)
        if room is not None:
            for pid in list(room.members):
                self._player_room.pop(pid, None)
