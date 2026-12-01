"""Unit tests for domain/room.py."""

from __future__ import annotations

import itertools
import random

import pytest

from app.domain.errors import IllegalTransition
from app.domain.match import MatchState
from app.domain.room import (
    ROOM_TRANSITIONS,
    AlreadyInRoom,
    CannotStartCountdown,
    InvalidRoomState,
    MatchInProgress,
    NotAMember,
    Room,
    RoomFull,
    RoomNotFound,
    RoomRegistry,
    RoomState,
    select_passage,
    validate_room_code,
)

PASSAGES = [("a", "alpha"), ("b", "bravo"), ("c", "charlie")]


def mk_registry():
    codes = iter(["AAAAAA", "BBBBBB", "CCCCCC", "DDDDDD"])
    return RoomRegistry(code_generator=lambda: next(codes))


def mk_room(n=2):
    reg = mk_registry()
    room = reg.create_room("p0", "u0", 0.0)
    for i in range(1, n):
        reg.join_room(room.room_code, f"p{i}", f"u{i}", float(i))
    return reg, room


def ready_all(room):
    for pid in list(room.members):
        room.set_ready(pid, True)


def start(room, now=10.0, seed=1):
    return room.start_countdown(
        now, PASSAGES, random.Random(seed), new_match_id=lambda: f"m{room.next_room_queue_sequence}{len(room.closed_match_ids)}"
    )


def racing_room(n=3):
    reg, room = mk_room(n)
    ready_all(room)
    start(room, 10.0)
    room.begin_racing(13.0)
    return reg, room


# ---- transitions
@pytest.mark.parametrize("a,b", list(itertools.product(list(RoomState), repeat=2)))
def test_room_transitions(a, b):
    room = Room("AAAAAA", "p0")
    room.state = a
    if (a, b) in ROOM_TRANSITIONS:
        room._transition(b)
        assert room.state is b
    else:
        with pytest.raises(IllegalTransition):
            room._transition(b)
        assert room.state is a


def test_room_legal_set_exact():
    assert len(ROOM_TRANSITIONS) == 5


# ---- codes / join gating
def test_validate_room_code():
    assert validate_room_code(" abcdef ") == "ABCDEF"
    for bad in ["ABCDE", "ABCDEFG", "ABCDE0", "", "ABCDEI"]:
        with pytest.raises(RoomNotFound):
            validate_room_code(bad)


def test_create_room_host_and_unique_codes():
    reg = RoomRegistry(code_generator=iter(["AAAAAA", "AAAAAA", "BBBBBB"]).__next__)
    r1 = reg.create_room("p0", "u0", 0.0)
    r2 = reg.create_room("p1", "u1", 0.0)
    assert r1.host_id == "p0" and r1.state is RoomState.LOBBY
    assert r1.room_code == "AAAAAA" and r2.room_code == "BBBBBB"


def test_join_case_insensitive_and_messages():
    reg, room = mk_room(1)
    reg.join_room("aaaaaa", "p1", "u1", 1.0)
    assert set(room.members) == {"p0", "p1"}
    with pytest.raises(RoomNotFound, match="room not found"):
        reg.join_room("ZZZZZZ", "p2", "u2", 2.0)
    with pytest.raises(RoomNotFound):
        reg.join_room("abc", "p2", "u2", 2.0)


def test_room_full():
    reg, room = mk_room(4)
    with pytest.raises(RoomFull, match="room full"):
        reg.join_room("AAAAAA", "p9", "u9", 9.0)
    assert "p9" not in room.members


@pytest.mark.parametrize("st", [RoomState.COUNTDOWN, RoomState.RACING, RoomState.FINISHED])
def test_match_in_progress(st):
    reg, room = mk_room(2)
    room.state = st
    with pytest.raises(MatchInProgress, match="match in progress"):
        reg.join_room("AAAAAA", "p9", "u9", 9.0)
    assert reg.room_code_of("p9") is None


def test_single_room_per_player():
    reg, room = mk_room(2)
    with pytest.raises(AlreadyInRoom) as e:
        reg.create_room("p1", "u1", 5.0)
    assert e.value.room_code == "AAAAAA"
    r2 = reg.create_room("p9", "u9", 5.0)
    with pytest.raises(AlreadyInRoom) as e:
        reg.join_room(r2.room_code, "p1", "u1", 6.0)
    assert e.value.room_code == "AAAAAA"
    assert "p1" not in r2.members


# ---- ready
def test_ready_only_own_flag():
    _, room = mk_room(3)
    room.set_ready("p1", True)
    assert [m.ready for m in room.members.values()] == [False, True, False]
    room.set_ready("p1", False)
    assert not any(m.ready for m in room.members.values())


def test_join_keeps_others_ready_and_new_not_ready():
    reg, room = mk_room(2)
    ready_all(room)
    reg.join_room("AAAAAA", "p2", "u2", 5.0)
    assert [m.ready for m in room.members.values()] == [True, True, False]


def test_leave_lobby_keeps_others_ready():
    reg, room = mk_room(3)
    ready_all(room)
    reg.leave_room("p2", 5.0)
    assert all(m.ready for m in room.members.values())


def test_set_ready_not_member_and_racing():
    _, room = racing_room(2)
    with pytest.raises(NotAMember):
        room.set_ready("zz", True)
    with pytest.raises(InvalidRoomState):
        room.set_ready("p0", False)


# ---- countdown
def test_single_member_ready_never_starts():
    _, room = mk_room(1)
    room.set_ready("p0", True)
    assert not room.can_start_countdown()
    with pytest.raises(CannotStartCountdown):
        start(room)
    assert room.state is RoomState.LOBBY and room.current_match is None


def test_not_all_ready_does_not_start():
    _, room = mk_room(3)
    room.set_ready("p0", True)
    room.set_ready("p1", True)
    assert not room.can_start_countdown()


@pytest.mark.parametrize("n", [2, 3, 4])
def test_countdown_start(n):
    _, room = mk_room(n)
    ready_all(room)
    assert room.can_start_countdown()
    m = start(room, 10.0)
    assert room.state is RoomState.COUNTDOWN and room.current_match is m
    assert m.state is MatchState.COUNTDOWN
    assert m.countdown_deadline == 13.0
    assert set(m.players) == set(room.members)
    assert room.last_passage_id == m.passage_id
    assert room.classify_match_id(m.match_id) == "CURRENT"
    assert room.classify_match_id("nope") == "UNKNOWN"


def test_countdown_cannot_start_twice():
    _, room = mk_room(2)
    ready_all(room)
    start(room)
    with pytest.raises(CannotStartCountdown):
        start(room)


def test_cancel_by_not_ready():
    _, room = mk_room(3)
    ready_all(room)
    m = start(room)
    assert room.set_ready("p1", False) is True
    assert m.state is MatchState.CANCELLED
    assert room.state is RoomState.LOBBY and room.current_match is None
    assert [x.ready for x in room.members.values()] == [True, False, True]
    assert room.classify_match_id(m.match_id) == "CLOSED"


def test_cancel_by_disconnect():
    _, room = mk_room(2)
    ready_all(room)
    m = start(room)
    room.cancel_countdown("p0")
    assert m.state is MatchState.CANCELLED and room.state is RoomState.LOBBY
    assert [x.ready for x in room.members.values()] == [False, True]


def test_cancel_by_leave():
    reg, room = mk_room(3)
    ready_all(room)
    m = start(room)
    _, res = reg.leave_room("p2", 11.0)
    assert res.countdown_cancelled and res.removed
    assert m.state is MatchState.CANCELLED and room.state is RoomState.LOBBY
    assert set(room.members) == {"p0", "p1"}
    assert all(x.ready for x in room.members.values())


def test_ready_true_in_countdown_noop():
    _, room = mk_room(2)
    ready_all(room)
    start(room)
    assert room.set_ready("p0", True) is False
    assert room.state is RoomState.COUNTDOWN


def test_cancel_outside_countdown_rejected():
    _, room = mk_room(2)
    with pytest.raises(InvalidRoomState):
        room.cancel_countdown("p0")


def test_begin_racing():
    _, room = mk_room(2)
    ready_all(room)
    m = start(room, 10.0)
    with pytest.raises(InvalidRoomState):
        room.begin_racing(12.0)
    room.begin_racing(13.0, 120.0)
    assert room.state is RoomState.RACING and m.state is MatchState.RACING
    assert m.start_time == 13.0 and m.max_duration_deadline == 133.0
    with pytest.raises(InvalidRoomState):
        room.begin_racing(14.0)


# ---- passage
def test_passage_exclusion():
    for seed in range(30):
        assert select_passage(PASSAGES, "b", random.Random(seed))[0] != "b"
    assert select_passage([("a", "x")], "a", random.Random(0)) == ("a", "x")
    with pytest.raises(ValueError):
        select_passage([], None, random.Random(0))


def test_successive_matches_never_repeat_passage():
    _, room = mk_room(2)
    rng = random.Random(7)
    prev = None
    for i in range(10):
        ready_all(room)
        m = room.start_countdown(float(i), PASSAGES, rng, new_match_id=lambda i=i: f"x{i}")
        assert m.passage_id != prev
        prev = m.passage_id
        room.cancel_countdown("p0")


# ---- host succession / empty
def test_host_succession_earliest_joiner():
    reg, room = mk_room(3)
    _, res = reg.leave_room("p0", 5.0)
    assert res.new_host_id == "p1" and room.host_id == "p1"
    _, res = reg.leave_room("p2", 6.0)
    assert res.new_host_id is None and room.host_id == "p1"


def test_last_member_leaves_deletes_room():
    reg, room = mk_room(1)
    _, res = reg.leave_room("p0", 5.0)
    assert res.room_empty and room.is_empty
    assert "AAAAAA" not in reg.rooms and reg.room_code_of("p0") is None
    with pytest.raises(RoomNotFound):
        reg.get("AAAAAA")
    with pytest.raises(NotAMember):
        reg.leave_room("p0", 6.0)


def test_player_can_join_after_leaving():
    reg, room = mk_room(2)
    reg.leave_room("p1", 3.0)
    r2 = reg.create_room("p1", "u1", 4.0)
    assert r2.room_code == "BBBBBB"


def test_delete_room_releases_players():
    reg, room = mk_room(2)
    reg.delete_room("AAAAAA")
    assert reg.room_code_of("p0") is None and not reg.rooms


# ---- racing leave / closure
def test_leave_during_race_marks_dnf_match_continues():
    reg, room = racing_room(3)
    m = room.current_match
    _, res = reg.leave_room("p1", 20.0)
    assert res.marked_dnf and room.state is RoomState.RACING
    assert m.players["p1"].status == "DNF"
    assert m.players["p0"].status == "ACTIVE" and m.players["p2"].status == "ACTIVE"
    assert "p1" not in room.members


def test_host_leaves_during_race():
    reg, room = racing_room(2)
    _, res = reg.leave_room("p0", 20.0)
    assert res.new_host_id == "p1"


def test_close_current_match_and_closed_id_immutable():
    _, room = racing_room(3)
    m = room.current_match
    from dataclasses import replace

    p0 = m.players["p0"]
    p0.typing = replace(p0.typing, correct_prefix_len=3)  # the only scorer wins (Req 43.13)
    room.close_current_match()
    assert room.state is RoomState.FINISHED and m.state is MatchState.FINISHED
    assert room.classify_match_id(m.match_id) == "CLOSED"
    assert m.winner_id == "p0"
    with pytest.raises(InvalidRoomState):
        room.close_current_match()


def test_close_requires_racing():
    _, room = mk_room(2)
    with pytest.raises(InvalidRoomState):
        room.close_current_match()


def test_return_to_lobby_after_finish():
    _, room = racing_room(2)
    old = room.current_match.match_id
    room.close_current_match()
    room.return_to_lobby()
    assert room.state is RoomState.LOBBY and room.current_match is None
    assert not any(m.ready for m in room.members.values())
    # closed id still known after returning to LOBBY (Req 36.2)
    assert room.classify_match_id(old) == "CLOSED"


def test_return_to_lobby_illegal_from_racing():
    _, room = racing_room(2)
    with pytest.raises(IllegalTransition):
        room.return_to_lobby()


def test_leave_in_finished_state_removes_member():
    reg, room = racing_room(2)
    room.close_current_match()
    _, res = reg.leave_room("p1", 50.0)
    assert res.removed and not res.marked_dnf and "p1" not in room.members


def test_matchmade_room_creation_and_join_rejection() -> None:
    from app.domain.room import AlreadyInRoom, AlreadySearching, RoomNotFound, RoomRegistry, RoomState

    reg = RoomRegistry()
    room = reg.create_matchmade_room(("a", "Alice"), ("b", "Bob"), now=1.0)
    assert room.matchmade and room.match_found_pending
    assert room.state is RoomState.LOBBY
    assert room.host_id == "a" and list(room.members) == ["a", "b"]
    assert reg.room_code_of("a") == reg.room_code_of("b") == room.room_code
    with pytest.raises(RoomNotFound):
        reg.join_room(room.room_code.lower(), "c", "Carol", now=2.0)
    with pytest.raises(RoomNotFound):  # even for a member of another room / a current member
        reg.join_room(room.room_code, "a", "Alice", now=2.0)
    with pytest.raises(AlreadyInRoom):
        reg.create_matchmade_room(("a", "Alice"), ("d", "Dan"), now=3.0)
    assert len(room.members) == 2
    assert AlreadySearching().code == "already_searching"
    _, res = reg.leave_room("a", now=4.0)
    assert res.new_host_id == "b"


def test_private_room_not_matchmade() -> None:
    from app.domain.room import RoomRegistry

    room = RoomRegistry().create_room("a", "Alice", now=0.0)
    assert not room.matchmade and not room.match_found_pending
