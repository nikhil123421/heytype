import asyncio
import json
from dataclasses import replace

from app.domain.match import Match, MatchPlayerState, MatchState
from app.domain.power_engine import Effect
from app.domain.room import Member, Room, RoomState
from app.domain.typing_engine import PlayerTypingState, TypedEntry
from app.realtime import broadcast as bc

PASSAGE = "abcdefghij"


def _typing(text, phantom=False, **kw):
    buf = tuple(TypedEntry.of_char(c) for c in text)
    if phantom:
        buf += (TypedEntry.phantom(),)
    return PlayerTypingState(typed_buffer=buf, **kw)


def _setup():
    room = Room(room_code="ABCDEF", host_id="p1")
    room.members["p1"] = Member("p1", "alice", sid="s1", ready=True, joined_at=1.0)
    room.members["p2"] = Member("p2", "bob", sid=None, ready=False, joined_at=2.0)
    room.state = RoomState.RACING
    match = Match("m1", "ABCDEF", "pid", PASSAGE, state=MatchState.RACING, start_time=100.0)
    match.players["p1"] = MatchPlayerState(
        typing=_typing("abcde", counted_correct=5, counted_total=5), joined_at=1.0
    )
    match.players["p2"] = MatchPlayerState(
        typing=_typing("axy", phantom=True, counted_correct=1, counted_total=3, armed_character="q"),
        joined_at=2.0,
    )
    room.current_match = match
    return room, match


def _keys(obj):
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield k
            yield from _keys(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _keys(v)


def _no_secrets(view):
    for k in _keys(view):
        low = str(k).lower()
        assert "token" not in low and "hash" not in low and low != "sid"


def test_lobby_view_fields():
    room, _ = _setup()
    room.state = RoomState.LOBBY
    room.current_match = None
    v = bc.room_state_view(room)
    assert v["room_code"] == "ABCDEF" and v["room_state"] == "LOBBY"
    assert v["current_match_id"] is None
    assert v["matchmade"] is False
    room.matchmade = True
    assert bc.room_state_view(room)["matchmade"] is True
    room.matchmade = False
    assert v["members"] == [
        {"player_id": "p1", "username": "alice", "ready": True, "host": True, "connected": True,
         "is_bot": False, "is_guest": False},
        {"player_id": "p2", "username": "bob", "ready": False, "host": False, "connected": False,
         "is_bot": False, "is_guest": False},
    ]
    json.dumps(v)
    _no_secrets(v)


def test_progress_rounding_and_status():
    room, match = _setup()
    v = bc.progress_update_view(match, 160.0, room)
    p1, p2 = v["players"]
    assert p1["progress"] == 50.0 and p1["accuracy"] == 100.0
    assert p1["wpm"] == 1.0  # (5 chars / 5) words / 1 min
    assert p2["progress"] == 10.0 and p2["accuracy"] == 33.3
    assert p2["status"] == "ACTIVE" and p2["connected"] is False
    match.players["p1"].status = "FINISHED"
    assert bc.progress_update_view(match, 500.0)["players"][0]["status"] == "FINISHED"


def test_progress_update_has_no_buffers():
    room, match = _setup()
    v = bc.progress_update_view(match, 110.0, room)
    ks = set(_keys(v))
    assert "typed_buffer" not in ks and "armed_character" not in ks
    _no_secrets(v)


def test_own_buffer_only_for_recipient():
    room, match = _setup()
    ms = lambda t: int(t * 1000)
    v1 = bc.match_state_for_recipient(room, match, "p1", 110.0, ms)
    v2 = bc.match_state_for_recipient(room, match, "p2", 110.0, ms)
    assert v1["you"]["typed_buffer"] == [{"c": c} for c in "abcde"]
    assert v2["you"]["typed_buffer"] == [{"c": "a"}, {"c": "x"}, {"c": "y"}, {"c": None, "phantom": True}]
    assert v2["you"]["armed_character"] == "q"
    for v in (v1, v2):
        json.dumps(v)
        _no_secrets(v)
        # "you" is the only place a buffer key may occur
        public = {k: val for k, val in v.items() if k != "you"}
        assert "typed_buffer" not in set(_keys(public))
    # p2's characters never appear in p1's view, and p1's never in p2's public part
    assert "xy" not in json.dumps(v1)
    assert v1["you"]["armed_character"] is None


def test_effects_view_only_active():
    room, match = _setup()
    match.players["p2"].active_effects = [
        Effect("FOG_OF_FEAR", "p1", "p2", 100.0, 105.0),
        Effect("FLIP_CURSE", "p1", "p2", 90.0, 101.0),
    ]
    ms = lambda t: int(t * 1000)
    eff = bc.active_effects_view(match, 102.0, ms)
    assert eff == [
        {"power": "FOG_OF_FEAR", "caster_id": "p1", "target_id": "p2",
         "start_time": 100000, "expiry_time": 105000}
    ]


def test_results_view_filters_fields():
    rows = [{"player_id": "p1", "rank": 1, "result": "FINISHED", "wpm": 1.0,
             "accuracy": 100.0, "coins_granted": None, "token_hash": "zzz", "typed_buffer": []}]
    v = bc.match_results_view("m", "p1", rows)
    _no_secrets(v)
    assert "typed_buffer" not in set(_keys(v))


def test_throttle_pure_logic():
    t = bc.ProgressThrottle(0.1)
    assert t.due_at(0.0) is None
    t.mark_changed()
    assert t.should_send(0.0)
    t.mark_sent(0.0)
    t.mark_changed()
    assert not t.should_send(0.05)
    assert t.due_at(0.05) == 0.1
    assert t.should_send(0.1)
    t.mark_sent(0.1)
    assert t.due_at(0.2) is None


class _Sim:
    """Fake clock whose sleep advances time."""

    def __init__(self):
        self.now = 0.0
        self.sent = []

    def clock(self):
        return self.now

    async def sleep(self, d):
        self.now += d
        await asyncio.sleep(0)


def _run(coro):
    return asyncio.run(coro)


def test_broadcaster_at_most_once_per_100ms_and_coalesces():
    async def main():
        sim = _Sim()
        value = {"v": 0}

        async def send():
            sim.sent.append((sim.now, value["v"]))

        b = bc.ProgressBroadcaster(send, sim.clock, sim.sleep, 0.1)
        value["v"] = 1
        b.notify_change()
        await b.wait_idle()
        assert sim.sent == [(0.0, 1)]
        # burst of changes inside the window coalesces to the latest value
        sim.now = 0.02
        for i in range(2, 7):
            value["v"] = i
            b.notify_change()
        await b.wait_idle()
        assert sim.sent[1] == (0.1, 6)
        assert len(sim.sent) == 2
        # long idle: next change is sent immediately
        sim.now = 5.0
        value["v"] = 9
        b.notify_change()
        await b.wait_idle()
        assert sim.sent[2] == (5.0, 9)
        times = [t for t, _ in sim.sent]
        assert all(b2 - a >= 0.1 - 1e-9 for a, b2 in zip(times, times[1:]))

    _run(main())


def test_final_change_flushed_within_500ms():
    async def main():
        sim = _Sim()
        value = {"v": 0}

        async def send():
            sim.sent.append((sim.now, value["v"]))

        b = bc.ProgressBroadcaster(send, sim.clock, sim.sleep)
        b.notify_change()
        await b.wait_idle()
        last_change = 0.0
        for i in range(1, 30):  # a change every 30 ms
            sim.now = i * 0.03
            value["v"] = i
            last_change = sim.now
            b.notify_change()
            await asyncio.sleep(0)
        await b.wait_idle()
        t, v = sim.sent[-1]
        assert v == 29 and t - last_change <= 0.5
        times = [x for x, _ in sim.sent]
        assert all(b2 - a >= 0.1 - 1e-9 for a, b2 in zip(times, times[1:]))

    _run(main())


def test_timed_payload_shapes_and_deadline():
    from app.schemas import socketio_schemas as sc

    room, match = _setup()
    ms = lambda t: int(t * 1000)
    # countdown carries the stream and the configured duration before racing starts
    match.countdown_deadline = 99.0
    cd = bc.match_countdown_view(match, 95000, ms, 120)
    sc.MatchCountdownPayload(**cd)
    assert cd["passage_text"] == PASSAGE and cd["match_duration_seconds"] == 120
    # started: deadline = start + duration
    match.max_duration_deadline = 220.0
    match.duration_seconds = 120
    st = bc.match_started_view(match, ms)
    sc.MatchStartedPayload(**st)
    assert set(st) == {"match_id", "start_time", "deadline_time"}
    assert st["deadline_time"] - st["start_time"] == 120_000
    # snapshot (resync / reconnect) carries buffer, deadline and duration
    snap = bc.match_state_for_recipient(room, match, "p1", 110.0, ms)
    assert snap["deadline_time"] == 220_000 and snap["match_duration_seconds"] == 120
    assert snap["you"]["typed_buffer"]
    for e in snap["players"]:
        sc.ProgressEntry(**e)


def test_progress_dnf_uses_snapshot():
    room, match = _setup()
    p = match.players["p2"]
    p.status = "DNF"
    p.dnf_correct_chars = 7
    entry = bc.progress_update_view(match, 150.0, room)["players"][1]
    assert entry["correct_chars"] == 7 and entry["progress"] == 70.0 and entry["status"] == "DNF"
