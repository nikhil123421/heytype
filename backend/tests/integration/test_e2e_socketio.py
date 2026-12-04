"""End-to-end Socket.IO + HTTP integration tests (tasks 17.1 and 22.11, Requirement 43).

Needs the real database (``HEXTYPE_INTEGRATION_DB=1``): each fixture starts its own
uvicorn process on a free port (the app reads the repo ``.env`` itself) and drives it
with real python-socketio clients over WebSocket. Matches are shortened with the
test-only ``HEXTYPE_TEST_CONFIG_OVERRIDES`` (``match_duration_seconds``); no
``app_config`` row is touched. All players are created with the ``e2e_`` username
prefix and removed again at the end (the fixtures assert that none remain).

Covers: handshake rejection, create -> join -> ready -> countdown (Text_Stream +
duration) -> started (deadline) -> compact acks -> power -> closure at the deadline
(no ``player_finished``, ``winner_declared`` before ``match_results``, MATCH_CLOSED
afterwards) -> results and exact rewards (10 net-WPM rule) -> stats -> rematch,
Winner rule, reconnect with full state, DNF at the deadline and after the 20 s racing
grace, resync (+ its rate limit) and countdown cancellation.

Requirements: 7.1, 7.5, 24.1, 26.5, 35.2, 36.16, 40.5, 43.1-43.23, 43.25.
"""

from __future__ import annotations

import asyncio
import json
import os
import socket
import subprocess
import sys
import time
import uuid
import zlib
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable, Optional

import httpx
import pytest
import socketio

from app.config import POWERS

pytestmark = pytest.mark.integration

BACKEND_DIR = Path(__file__).resolve().parents[2]
ORIGINS = "http://localhost:5173,http://127.0.0.1:5173"
KEY_INTERVAL = 0.045  # ~22 keys/s, under the 30/s token bucket refill

MATCH_DURATION = 10  # short matches for the test servers (test-only override)
LONG_DURATION = 30  # server that outlives the 20 s racing grace
OVERRIDES = {"match_duration_seconds": MATCH_DURATION}
LONG_OVERRIDES = {"match_duration_seconds": LONG_DURATION}


def min_chars(duration: int) -> int:
    """Smallest Correct_Chars reaching 10 net WPM: chars * 60 >= 10 * 5 * duration."""
    return -(-(10 * 5 * duration) // 60)


MIN_CHARS = min_chars(MATCH_DURATION)  # 9
assert MIN_CHARS == 9


# ----------------------------------------------------------------- helpers


class Client:
    """A Socket.IO client that records every server event with a timestamp."""

    def __init__(self) -> None:
        self.sio = socketio.AsyncClient(reconnection=False)
        self.events: list[tuple[float, str, Any]] = []
        self.sio.on("*", self._on_any)

    async def _on_any(self, event: str, *args: Any) -> None:
        self.events.append((time.monotonic(), event, args[0] if args else None))

    async def connect(
        self, url: str, token: Optional[str], room_code: Optional[str] = None
    ) -> None:
        auth: Optional[dict[str, str]] = None
        if token is not None:
            auth = {"player_token": token}
            if room_code is not None:
                auth["room_code"] = room_code
        await self.sio.connect(url, auth=auth, transports=["websocket"], wait_timeout=10)

    async def call(self, event: str, data: Any = None, timeout: float = 10) -> Any:
        return await self.sio.call(event, data, timeout=timeout)

    async def wait(
        self,
        event: str,
        pred: Callable[[Any], bool] = lambda d: True,
        start: int = 0,
        timeout: float = 15,
    ) -> tuple[int, Any]:
        """Return ``(index, payload)`` of the first matching event at or after ``start``."""
        deadline = time.monotonic() + timeout
        while True:
            for i in range(start, len(self.events)):
                _, name, data = self.events[i]
                if name == event and pred(data):
                    return i, data
            if time.monotonic() > deadline:
                counts: dict[str, int] = {}
                for e in self.events[start:]:
                    counts[e[1]] = counts.get(e[1], 0) + 1
                raise AssertionError(f"timed out waiting for {event!r}; received {counts}")
            await asyncio.sleep(0.02)

    def count(self, event: str) -> int:
        return sum(1 for e in self.events if e[1] == event)

    def index_of(self, event: str) -> int:
        for i, e in enumerate(self.events):
            if e[1] == event:
                return i
        raise AssertionError(f"{event!r} not received")

    async def close(self) -> None:
        if self.sio.connected:
            await self.sio.disconnect()


class Player:
    def __init__(self, username: str, body: dict[str, Any]) -> None:
        self.username = username
        self.player_id: str = body["player_id"]
        self.token: str = body["player_token"]
        self.headers = {"Authorization": f"Bearer {self.token}"}
        self.client = Client()
        self.seq = 0  # last Sequence_Number sent in the current Match
        self.crc = 0  # CRC-32 of the characters typed so far (all correct)


async def register(http: httpx.AsyncClient) -> Player:
    """Create a SAVED e2e_ player directly in the database (``/api/register`` now makes guests).

    The row is what a Google sign-in would create: starting balance and ledger credit included,
    the token stored only as its HMAC hash. ``purge_e2e_players`` removes it again.
    """
    from app.config import GameConfig, Settings
    from app.domain.ids import generate_token
    from app.repositories import players_repo
    from app.repositories.db import create_pool, load_config_overrides
    from app.services.auth_service import hash_token

    settings = Settings()
    username = "e2e_" + uuid.uuid4().hex[:8]
    token = generate_token()
    pool = await create_pool(settings.DATABASE_URL, min_size=1, max_size=1)
    try:
        cfg = GameConfig.from_mapping(await load_config_overrides(pool))
        async with pool.acquire() as c:
            async with c.transaction():
                rec = await players_repo.create_player_with_starting_balance(
                    c, username, hash_token(token, settings.TOKEN_HASH_KEY),
                    cfg["reward.starting_balance"],
                )
    finally:
        await pool.close()
    return Player(username, {"player_id": str(rec.player_id), "player_token": token})


async def register_guest(http: httpx.AsyncClient) -> Player:
    """In-memory guest through ``POST /api/register`` (never touches the database)."""
    for _ in range(30):
        username = "e2e_" + uuid.uuid4().hex[:8]
        r = await http.post("/api/register", json={"username": username})
        if r.status_code == 429:
            await asyncio.sleep(5)
            continue
        assert r.status_code == 201, r.status_code
        return Player(username, r.json())
    raise AssertionError("registration stayed rate limited")


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_server(
    port: int, log_path: Path, overrides: Optional[dict[str, Any]] = None
) -> subprocess.Popen:
    """Start uvicorn; ``overrides`` go through the test-only config override (Req 43.25)."""
    env = dict(os.environ)
    for k in ("HEXTYPE_ENV_FILE", "HEXTYPE_SKIP_DB", "DATABASE_URL", "TOKEN_HASH_KEY",
              "HEXTYPE_TEST_CONFIG_OVERRIDES"):
        env.pop(k, None)  # the app reads the repo .env itself
    env["CORS_ORIGINS"] = ORIGINS
    env["HEXTYPE_INTEGRATION_DB"] = "1"
    env["HEXTYPE_TEST_CONFIG_OVERRIDES"] = json.dumps(
        OVERRIDES if overrides is None else overrides)
    log = open(log_path, "wb")
    return subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:asgi_app", "--host", "127.0.0.1",
         "--port", str(port), "--log-level", "warning"],
        cwd=str(BACKEND_DIR), env=env, stdout=log, stderr=subprocess.STDOUT,
    )


def wait_ready(base: str, proc: subprocess.Popen, timeout: float = 40) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise RuntimeError("server exited during startup")
        try:
            r = httpx.get(base + "/ready", timeout=3)
            if r.status_code == 200 and r.json() == {"status": "ready"}:
                return
        except httpx.HTTPError:
            pass
        time.sleep(0.3)
    raise RuntimeError("server not ready in time")


async def purge_e2e_players() -> int:
    """Delete every ``e2e_`` player and what they created (FK-safe order).

    Returns the number of ``e2e_`` players still present afterwards (0 when clean).
    """
    from app.config import Settings
    from app.repositories.db import create_pool

    pool = await create_pool(Settings().DATABASE_URL, max_size=2)
    try:
        async with pool.acquire() as c:
            async with c.transaction():
                ids = [r["player_id"] for r in await c.fetch(
                    "SELECT player_id FROM players WHERE username_lower LIKE 'e2e\\_%'")]
                if ids:
                    mids = [r["match_id"] for r in await c.fetch(
                        "SELECT DISTINCT match_id FROM match_players WHERE player_id = ANY($1::uuid[])",
                        ids)]
                    await c.execute("DELETE FROM match_players WHERE match_id = ANY($1::uuid[])", mids)
                    await c.execute("DELETE FROM matches WHERE match_id = ANY($1::uuid[])", mids)
                    await c.execute("DELETE FROM matches WHERE winner_id = ANY($1::uuid[])", ids)
                    await c.execute("DELETE FROM transaction_ledger WHERE player_id = ANY($1::uuid[])", ids)
                    await c.execute("DELETE FROM purchases WHERE player_id = ANY($1::uuid[])", ids)
                    await c.execute("DELETE FROM inventory WHERE player_id = ANY($1::uuid[])", ids)
                    await c.execute("DELETE FROM players WHERE player_id = ANY($1::uuid[])", ids)
            return await c.fetchval(
                "SELECT count(*) FROM players WHERE username_lower LIKE 'e2e\\_%'")
    finally:
        await pool.close()


def make_server_fixture(name: str, overrides: Optional[dict[str, Any]]):
    @pytest.fixture(scope="module")
    def _fixture(tmp_path_factory):
        port = _free_port()
        log_path = tmp_path_factory.mktemp(name) / "server.log"
        proc = start_server(port, log_path, overrides)
        base = f"http://127.0.0.1:{port}"
        try:
            wait_ready(base, proc)
        except Exception:
            proc.terminate()
            tail = log_path.read_text(errors="replace")[-1500:] if log_path.exists() else ""
            raise RuntimeError(f"server failed to start. log tail:\n{tail}")
        yield base
        proc.terminate()
        try:
            proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            proc.kill()
        assert asyncio.run(purge_e2e_players()) == 0, "e2e_ players remain after cleanup"

    return _fixture


base_url = make_server_fixture("e2e", None)
long_base_url = make_server_fixture("e2e_long", LONG_OVERRIDES)


# ------------------------------------------------------- shared race helpers


def crc_step(crc: int, ch: str) -> int:
    return zlib.crc32(bytes((ord(ch),)), crc)


async def type_chars(p: Player, match_id: str, stream: str, count: int,
                     interval: float = KEY_INTERVAL) -> None:
    """Type ``count`` correct characters, checking every compact ack (Req 43.19)."""
    for _ in range(count):
        pos = p.seq  # buffer length before this key
        ch = stream[pos]
        p.seq += 1
        ack = await p.client.call("keystroke", {
            "match_id": match_id, "event_id": uuid.uuid4().hex,
            "sequence_number": p.seq, "key": ch})
        assert ack.get("outcome") == "APPLIED", ack
        p.crc = crc_step(p.crc, ch)
        assert "typed_buffer" not in ack, "the full buffer belongs to resync only (43.20)"
        assert ack["buffer_length"] == pos + 1 and ack["correct_prefix_len"] == pos + 1, ack
        assert len(ack["tail"]) == min(64, pos + 1), ack
        assert ack["tail"][-1] == {"c": ch}, ack
        assert ack["buffer_digest"] == f"{p.crc:08x}", ack
        assert ack["last_consumed_sequence"] == p.seq and ack["armed_character"] is None
        await asyncio.sleep(interval)


async def setup_race(base: str, http: httpx.AsyncClient, duration: int = MATCH_DURATION):
    """Two registered, connected players race: Room -> Ready -> Countdown -> started."""
    a, b = await register(http), await register(http)
    await a.client.connect(base, a.token)
    await b.client.connect(base, b.token)
    created = await a.client.call("create_room")
    assert created["ok"] is True, created
    code = created["room_code"]
    assert (await b.client.call("join_room", {"room_code": code}))["ok"]
    assert (await a.client.call("toggle_ready", {"ready": True}))["ok"]
    assert (await b.client.call("toggle_ready", {"ready": True}))["ok"]
    _, cd_a = await a.client.wait("match_countdown")
    _, cd_b = await b.client.wait("match_countdown")
    assert cd_a["passage_text"] == cd_b["passage_text"] and cd_a["match_id"] == cd_b["match_id"]
    stream = cd_a["passage_text"]
    assert 3700 <= len(stream) <= 4000, len(stream)  # Req 43.2
    assert cd_a["match_duration_seconds"] == duration, cd_a
    ia, st_a = await a.client.wait("match_started", timeout=10)
    _, st_b = await b.client.wait("match_started", timeout=10)
    assert st_a["deadline_time"] - st_a["start_time"] == duration * 1000, st_a  # Req 43.1
    assert st_b["deadline_time"] == st_a["deadline_time"]
    return SimpleNamespace(
        a=a, b=b, code=code, match_id=cd_a["match_id"], stream=stream, started=st_a,
        t_started=a.client.events[ia][0], duration=duration)


async def await_results(race, duration: int = MATCH_DURATION, paid: bool = False):
    """Wait for ``match_results`` (first one, or the one carrying coins when ``paid``)."""
    a = race.a.client
    if paid:
        _, res = await a.wait(
            "match_results", lambda d: all(r["coins_granted"] is not None for r in d["players"]),
            timeout=45)
        return res
    i, res = await a.wait("match_results", timeout=duration + 10)
    return i, res


def assert_closed_at_deadline(race, i_res: int) -> float:
    closed_after = race.a.client.events[i_res][0] - race.t_started
    assert race.duration - 0.5 <= closed_after <= race.duration + 1.5, closed_after
    return round(closed_after, 2)


async def assert_closure_events(
    race, i_res: int, winner: Optional[str], b_connected: bool = True
) -> None:
    """No player_finished; winner_declared (if any) before match_results (Req 43.23)."""
    for p in (race.a, race.b):
        assert p.client.count("player_finished") == 0
    if winner is None:
        assert race.a.client.count("winner_declared") == 0
        assert race.b.client.count("winner_declared") == 0
    else:
        # tolerate client-side delivery jitter; the order check below is index based
        await _wait_present(race.a.client, "winner_declared")
        iw = race.a.client.index_of("winner_declared")
        assert iw < i_res
        assert race.a.client.events[iw][2]["player_id"] == winner
        if b_connected:
            await _wait_present(race.b.client, "winner_declared")
            await _wait_present(race.b.client, "match_results")
            ib = race.b.client.index_of("winner_declared")
            assert ib < race.b.client.index_of("match_results")


async def _wait_present(c: "Client", event: str, timeout: float = 2.0) -> None:
    deadline = time.monotonic() + timeout
    while c.count(event) == 0 and time.monotonic() < deadline:
        await asyncio.sleep(0.02)


async def assert_match_closed_rejection(p: Player, match_id: str) -> None:
    late = await p.client.call("keystroke", {
        "match_id": match_id, "event_id": uuid.uuid4().hex,
        "sequence_number": p.seq + 1, "key": "x"})
    assert late.get("reason") == "MATCH_CLOSED", late


# ------------------------------------------------------------- full flow


async def full_flow(base: str, log: Callable[[str], None] = lambda s: None) -> dict[str, Any]:
    """Two real clients race one timed Match end to end. Returns timings and results."""
    t0 = time.monotonic()
    out: dict[str, Any] = {}

    def mark(label: str) -> None:
        out[label] = round(time.monotonic() - t0, 2)
        log(f"[{out[label]:6.2f}s] {label}")

    async with httpx.AsyncClient(base_url=base, timeout=20) as http:
        # b) registration, profile, shop
        a, b = await register(http), await register(http)
        mark("registered_two_players")
        for p in (a, b):
            me = await http.get("/api/me", headers=p.headers)
            assert me.status_code == 200 and me.json()["coin_balance"] == 300
        shop = await http.get("/api/shop", headers=a.headers)
        assert shop.status_code == 200 and set(shop.json()["prices"]) == set(POWERS)
        mark("profile_and_shop")

        # c) purchase + idempotent replay
        pid = uuid.uuid4().hex
        body = {"purchase_id": pid, "power": "SHADOW_FLICKER", "quantity": 1}
        r1 = await http.post("/api/purchases", json=body, headers=a.headers)
        assert r1.status_code == 200, r1.text
        assert r1.json()["coin_balance"] == 200 and r1.json()["inventory"]["SHADOW_FLICKER"] == 1
        r2 = await http.post("/api/purchases", json=body, headers=a.headers)
        assert r2.status_code == 200 and r2.json()["coin_balance"] == 200
        assert r2.json()["inventory"]["SHADOW_FLICKER"] == 1
        mark("purchase_and_replay")

        # d) sockets, room, ready, countdown, start
        try:
            await a.client.connect(base, a.token)
            await b.client.connect(base, b.token)
            mark("sockets_connected")
            created = await a.client.call("create_room")
            assert created["ok"] is True, created
            code = created["room_code"]
            joined = await b.client.call("join_room", {"room_code": code.lower()})
            assert joined["ok"] is True, joined
            # Loadout (45.6-45.9): A stores one, B owns nothing, so an empty snapshot
            assert (await a.client.call("set_loadout", {"powers": ["SHADOW_FLICKER"]}))["loadout"] == ["SHADOW_FLICKER"]
            bad = await a.client.call("set_loadout", {"powers": ["IRON_WILL"]})
            assert bad["ok"] is False and bad["error_code"] == "LOADOUT_INVALID"
            assert (await a.client.call("toggle_ready", {"ready": True}))["ok"]
            assert (await b.client.call("toggle_ready", {"ready": True}))["ok"]
            mark("both_ready")
            _, cd_a = await a.client.wait("match_countdown")
            _, cd_b = await b.client.wait("match_countdown")
            assert cd_a["passage_text"] == cd_b["passage_text"]
            assert cd_a["match_id"] == cd_b["match_id"]
            match_id, stream = cd_a["match_id"], cd_a["passage_text"]
            _, ls_a = await a.client.wait("loadout_snapshot")
            _, ls_b = await b.client.wait("loadout_snapshot")
            assert ls_a["loadout_snapshot"] == ["SHADOW_FLICKER"] and ls_b["loadout_snapshot"] == []
            assert 3700 <= len(stream) <= 4000, len(stream)
            assert cd_a["match_duration_seconds"] == MATCH_DURATION
            mark("countdown_received")
            ia, st = await a.client.wait("match_started", timeout=10)
            await b.client.wait("match_started", timeout=10)
            t_started = a.client.events[ia][0]
            assert st["deadline_time"] - st["start_time"] == MATCH_DURATION * 1000
            mark("match_started")

            # resync returns the FULL buffer (43.20); 1/s limit (40.5)
            rs = await b.client.call("resync", {"match_id": match_id})
            assert rs["ok"] is True and rs["typed_buffer"] == [] and rs["last_consumed_sequence"] == 0
            assert rs["deadline_time"] == st["deadline_time"]
            assert rs["effects"] == [] and rs["shifted_positions"] == [] and rs["ward"] is None
            assert rs["loadout_snapshot"] == []
            assert rs["match_duration_seconds"] == MATCH_DURATION
            rs2 = await b.client.call("resync", {"match_id": match_id})
            assert rs2["ok"] is False and rs2["error_code"] == "rate_limited"
            mark("resync_and_limit")

            # e) power activation A -> B
            act = await a.client.call("activate_power", {
                "match_id": match_id, "activation_request_id": uuid.uuid4().hex,
                "power": "SHADOW_FLICKER", "target_player_id": b.player_id})
            assert act["ok"] is True, act
            _, eff = await b.client.wait("effect_started")
            assert eff["power"] == "SHADOW_FLICKER" and eff["target_id"] == b.player_id
            await a.client.wait("effect_started")
            inv = await http.get("/api/inventory", headers=a.headers)
            assert inv.json()["inventory"].get("SHADOW_FLICKER", 0) == 0
            mark("power_activated")

            # f) typing: A 40 chars, B 20 chars, compact acks checked on every key
            await asyncio.gather(
                type_chars(a, match_id, stream, 40), type_chars(b, match_id, stream, 20))
            mark("typed")
            assert a.client.count("progress_update") > 0 and b.client.count("progress_update") > 0
            _, pu = await a.client.wait(
                "progress_update",
                lambda d: any(e["player_id"] == a.player_id and e["correct_chars"] == 40
                              for e in d["players"]))
            entry = next(e for e in pu["players"] if e["player_id"] == a.player_id)
            assert set(entry) >= {"player_id", "correct_chars", "progress", "wpm",
                                  "accuracy", "status"}

            # g) closure at the deadline: no Finish, winner_declared before results
            i_res, res = await a.client.wait("match_results", timeout=MATCH_DURATION + 10)
            closed_after = a.client.events[i_res][0] - t_started
            assert MATCH_DURATION - 0.5 <= closed_after <= MATCH_DURATION + 1.5, closed_after
            out["closed_after_deadline_s"] = round(closed_after - MATCH_DURATION, 2)
            mark("match_results")
            assert a.client.count("player_finished") == 0 == b.client.count("player_finished")
            iw, win = await a.client.wait("winner_declared")
            assert iw < i_res and win["player_id"] == a.player_id
            ibw, win_b = await b.client.wait("winner_declared")
            assert win_b["player_id"] == a.player_id
            assert ibw < b.client.index_of("match_results")
            await b.client.wait("effect_expired", timeout=15)
            await assert_match_closed_rejection(a, match_id)  # Req 43.5
            assert res["match_id"] == match_id and res["winner_id"] == a.player_id
            assert res["match_duration_seconds"] == MATCH_DURATION
            rows = {r["player_id"]: r for r in res["players"]}
            ra, rb = rows[a.player_id], rows[b.player_id]
            assert ra["rank"] == 1 and rb["rank"] == 2
            assert ra["result"] == "FINISHED" and rb["result"] == "FINISHED"
            assert (ra["correct_chars"], rb["correct_chars"]) == (40, 20)
            assert ra["score"] == ra["wpm"] > rb["wpm"] > 0
            assert rb["score"] == rb["wpm"]
            assert ra["accuracy"] == 100.0 and rb["accuracy"] == 100.0

            # rewards (43.15): A 40 + 120 + 40, B 40 + 40 (both >= 9 chars, 100 % accuracy)
            _, paid = await a.client.wait(
                "match_results",
                lambda d: all(r["coins_granted"] is not None for r in d["players"]),
                timeout=45)
            prows = {r["player_id"]: r for r in paid["players"]}
            assert prows[a.player_id]["coins_granted"] == 200, prows[a.player_id]
            assert prows[b.player_id]["coins_granted"] == 80, prows[b.player_id]
            assert prows[a.player_id]["coins_capped"] is False
            assert prows[b.player_id]["coins_capped"] is False
            mark("coins_granted_visible")
            hist = (await http.get("/api/matches?limit=20", headers=a.headers)).json()["matches"]
            assert hist[0]["placement"] == 1 and hist[0]["result"] == "FINISHED"
            assert hist[0]["coins_granted"] == 200 and hist[0]["player_count"] == 2
            hb = (await http.get("/api/matches?limit=20", headers=b.headers)).json()["matches"]
            assert hb[0]["coins_granted"] == 80
            assert (await http.get("/api/me", headers=a.headers)).json()["coin_balance"] == 400
            assert (await http.get("/api/me", headers=b.headers)).json()["coin_balance"] == 380

            # statistics
            st_a = (await http.get("/api/stats", headers=a.headers)).json()
            assert st_a["matches_played"] == 1 and st_a["wins"] == 1, st_a
            assert st_a["total_coins_earned"] == 200
            mark("stats_ok")

            # h) rematch returns the Room to LOBBY
            rm = await a.client.call("request_rematch")
            assert rm["ok"] is True, rm
            i, _ = await a.client.wait("room_returned_to_lobby", timeout=10)
            _, rstate = await a.client.wait(
                "room_state", pred=lambda d: d["room_state"] == "LOBBY", start=i)
            assert rstate["room_code"] == code
            mark("rematch_lobby")
        finally:
            await a.client.close()
            await b.client.close()
    return out


async def test_handshake_rejected_without_or_with_bad_token(base_url):
    for token in (None, "not-a-real-token", "x" * 43):
        c = Client()
        with pytest.raises(socketio.exceptions.ConnectionError):
            await c.connect(base_url, token)
        await c.close()


async def test_full_timed_match_flow(base_url):
    result = await full_flow(base_url, log=lambda s: print(s))
    print(f"[full_timed_match_flow] total {result['rematch_lobby']}s, closure "
          f"{result['closed_after_deadline_s']}s after the deadline")


# ------------------------------------------------- Winner rule and thresholds


async def run_timed_scenario(base: str, chars_a: int, chars_b: int):
    """Race A and B typing ``chars_*`` correct characters; returns (race, closed, results)."""
    async with httpx.AsyncClient(base_url=base, timeout=30) as http:
        race = await setup_race(base, http)
        try:
            tasks = []
            if chars_a:
                tasks.append(type_chars(race.a, race.match_id, race.stream, chars_a))
            if chars_b:
                tasks.append(type_chars(race.b, race.match_id, race.stream, chars_b))
            await asyncio.gather(*tasks)
            i_res, res = await await_results(race)
            closed = assert_closed_at_deadline(race, i_res)
            paid = await await_results(race, paid=True)
            return race, i_res, closed, res, paid
        finally:
            await race.a.client.close()
            await race.b.client.close()


def rows_of(res) -> dict[str, dict[str, Any]]:
    return {r["player_id"]: r for r in res["players"]}


async def test_winner_rule_one_types_one_does_not(base_url):
    """43.10, 43.12, 43.15: exactly the minimum chars (9) earn Participation + Win + Accuracy."""
    t0 = time.monotonic()
    race, i_res, closed, res, paid = await run_timed_scenario(base_url, MIN_CHARS, 0)
    a, b = race.a, race.b
    await assert_closure_events(race, i_res, a.player_id)
    assert res["winner_id"] == a.player_id
    rows = rows_of(res)
    assert rows[a.player_id]["rank"] == 1 and rows[b.player_id]["rank"] == 2
    assert rows[b.player_id]["result"] == "FINISHED"  # full-time, just no characters
    assert rows[b.player_id]["score"] == 0 and rows[b.player_id]["correct_chars"] == 0
    assert rows[a.player_id]["correct_chars"] == MIN_CHARS
    pr = rows_of(paid)
    assert pr[a.player_id]["coins_granted"] == 200 and pr[b.player_id]["coins_granted"] == 0
    print(f"[winner_rule_one_types] closure {closed}s, {time.monotonic() - t0:.1f}s")


async def test_below_threshold_declares_winner_but_pays_nothing(base_url):
    """43.12 vs 43.16: 2 chars each stays < 10 avg held WPM over 10 s -> Winner exists (score > 0) but nobody is paid."""
    t0 = time.monotonic()
    race, i_res, closed, res, paid = await run_timed_scenario(base_url, 2, 2)
    assert res["winner_id"] in (race.a.player_id, race.b.player_id)
    await assert_closure_events(race, i_res, res["winner_id"])
    rows = rows_of(res)
    assert sorted(r["rank"] for r in rows.values()) == [1, 2]
    assert all(0 < r["wpm"] < 10.0 for r in rows.values()), rows
    pr = rows_of(paid)
    assert all(r["coins_granted"] == 0 for r in pr.values()), pr
    print(f"[below_threshold] closure {closed}s, {time.monotonic() - t0:.1f}s")


async def test_nobody_types_means_no_winner_and_no_coins(base_url):
    """43.12, 43.16: score 0 for everybody -> no winner_declared, winner_id null, no coins."""
    t0 = time.monotonic()
    race, i_res, closed, res, paid = await run_timed_scenario(base_url, 0, 0)
    await assert_closure_events(race, i_res, None)
    assert res["winner_id"] is None
    rows = rows_of(res)
    assert sorted(r["rank"] for r in rows.values()) == [1, 2]
    assert all(r["result"] == "FINISHED" and r["score"] == 0 for r in rows.values())
    assert all(r["coins_granted"] == 0 for r in rows_of(paid).values())
    print(f"[nobody_types] closure {closed}s, {time.monotonic() - t0:.1f}s")


# ------------------------------------------------ disconnect / reconnect / DNF


async def test_disconnect_within_grace_at_deadline_is_dnf(base_url):
    """43.11, 43.14: B drops mid-race and is still within the 20 s grace at the deadline."""
    t0 = time.monotonic()
    async with httpx.AsyncClient(base_url=base_url, timeout=30) as http:
        race = await setup_race(base_url, http)
        a, b = race.a, race.b
        try:
            await type_chars(b, race.match_id, race.stream, 12)
            await b.client.sio.disconnect()
            await a.client.wait("player_disconnected", timeout=5)
            await type_chars(a, race.match_id, race.stream, 40)
            i_res, res = await await_results(race)
            closed = assert_closed_at_deadline(race, i_res)
            await assert_closure_events(race, i_res, a.player_id, b_connected=False)
            rows = rows_of(res)
            assert rows[a.player_id]["rank"] == 1 and rows[a.player_id]["result"] == "FINISHED"
            assert rows[b.player_id]["rank"] == 2 and rows[b.player_id]["result"] == "DNF"
            assert rows[b.player_id]["correct_chars"] == 12  # frozen at the DNF instant
            paid = rows_of(await await_results(race, paid=True))
            assert paid[a.player_id]["coins_granted"] == 200
            assert paid[b.player_id]["coins_granted"] == 0  # no reward for a DNF Player
        finally:
            await a.client.close()
            await b.client.close()
    print(f"[disconnect_at_deadline] closure {closed}s, {time.monotonic() - t0:.1f}s")


async def test_reconnect_during_race_gets_full_state(base_url):
    """24.x, 43.20: the reconnected_state carries the full Typed_Buffer and the stream."""
    t0 = time.monotonic()
    async with httpx.AsyncClient(base_url=base_url, timeout=30) as http:
        race = await setup_race(base_url, http)
        a, b = race.a, race.b
        try:
            await type_chars(b, race.match_id, race.stream, 10)
            await b.client.sio.disconnect()
            await a.client.wait("player_disconnected", timeout=5)
            b.client = Client()
            await b.client.connect(base_url, b.token, room_code=race.code)
            _, state = await b.client.wait("reconnected_state", timeout=5)
            m = state["match"]
            assert m["passage_text"] == race.stream
            assert m["deadline_time"] == race.started["deadline_time"]
            assert m["match_duration_seconds"] == MATCH_DURATION
            assert len(m["you"]["typed_buffer"]) == 10
            assert m["you"]["last_consumed_sequence"] == 10
            await a.client.wait("player_reconnected", timeout=5)
            await type_chars(b, race.match_id, race.stream, 5)  # continues, seq 11..15
            i_res, res = await await_results(race)
            closed = assert_closed_at_deadline(race, i_res)
            rows = rows_of(res)
            assert rows[b.player_id]["result"] == "FINISHED" and rows[b.player_id]["correct_chars"] == 15
            assert res["winner_id"] == b.player_id
            assert rows[a.player_id]["rank"] == 2
        finally:
            await a.client.close()
            await b.client.close()
    print(f"[reconnect_full_state] closure {closed}s, {time.monotonic() - t0:.1f}s")


async def test_dnf_after_racing_grace_expires(long_base_url):
    """43.13: 20 s grace in RACING; B is DNF after it, well before the 30 s deadline."""
    t0 = time.monotonic()
    async with httpx.AsyncClient(base_url=long_base_url, timeout=30) as http:
        race = await setup_race(long_base_url, http, duration=LONG_DURATION)
        a, b = race.a, race.b
        try:
            await type_chars(b, race.match_id, race.stream, 15)
            await type_chars(a, race.match_id, race.stream, 40)
            await b.client.sio.disconnect()
            t_dc = time.monotonic()
            await a.client.wait("player_disconnected", timeout=5)
            # inside the grace B is not DNF (the Match is still racing for B)
            await asyncio.sleep(15 - (time.monotonic() - t_dc))
            await type_chars(a, race.match_id, race.stream, 1)
            _, pu = await a.client.wait(
                "progress_update",
                lambda d: any(e["player_id"] == b.player_id and e["status"] == "ACTIVE"
                              for e in d["players"]) and
                          any(e["player_id"] == a.player_id and e["correct_chars"] == 41
                              for e in d["players"]), timeout=5)
            # after the grace (20 s) expired, B is DNF while the Match is still open
            await asyncio.sleep(max(0.0, 21.5 - (time.monotonic() - t_dc)))
            assert a.client.count("match_results") == 0
            await type_chars(a, race.match_id, race.stream, 1)
            _, pu = await a.client.wait(
                "progress_update",
                lambda d: any(e["player_id"] == b.player_id and e["status"] == "DNF"
                              for e in d["players"]) and
                          any(e["player_id"] == a.player_id and e["correct_chars"] == 42
                              for e in d["players"]), timeout=5)
            grace_dnf_at = round(time.monotonic() - t_dc, 1)
            assert a.client.count("match_results") == 0
            i_res, res = await a.client.wait("match_results", timeout=LONG_DURATION + 10)
            closed = assert_closed_at_deadline(race, i_res)
            rows = rows_of(res)
            assert rows[b.player_id]["result"] == "DNF" and rows[b.player_id]["rank"] == 2
            assert rows[b.player_id]["correct_chars"] == 15
            assert rows[a.player_id]["result"] == "FINISHED" and rows[a.player_id]["rank"] == 1
            assert res["winner_id"] == a.player_id
            assert a.client.count("player_finished") == 0
            paid = rows_of(await await_results(race, paid=True))
            # A: 42 chars = 16.8 net WPM over 30 s: 40 + 120 + 40; DNF B: nothing
            assert paid[a.player_id]["coins_granted"] == 200
            assert paid[b.player_id]["coins_granted"] == 0
        finally:
            await a.client.close()
            await b.client.close()
    print(f"[dnf_after_grace] DNF seen {grace_dnf_at}s after the drop, closure {closed}s, "
          f"{time.monotonic() - t0:.1f}s")


# -------------------------------------------------- lobby / countdown guards


async def test_countdown_cancellation_and_unready(base_url):
    async with httpx.AsyncClient(base_url=base_url, timeout=20) as http:
        a, b = await register(http), await register(http)
        try:
            await a.client.connect(base_url, a.token)
            await b.client.connect(base_url, b.token)
            code = (await a.client.call("create_room"))["room_code"]
            assert (await b.client.call("join_room", {"room_code": code}))["ok"]
            assert (await a.client.call("toggle_ready", {"ready": True}))["ok"]
            assert (await b.client.call("toggle_ready", {"ready": True}))["ok"]
            await a.client.wait("match_countdown")
            # B un-readies during the Countdown -> immediate cancellation (7.5)
            assert (await b.client.call("toggle_ready", {"ready": False}))["ok"]
            i, cancelled = await a.client.wait("countdown_cancelled", timeout=5)
            assert cancelled["reason"] == "member_not_ready"
            _, state = await a.client.wait(
                "room_state", pred=lambda d: d["room_state"] == "LOBBY", start=i, timeout=5)
            ready = {m["player_id"]: m["ready"] for m in state["members"]}
            assert ready[b.player_id] is False and ready[a.player_id] is True
            await asyncio.sleep(3.5)  # the old Countdown must not fire
            assert a.client.count("match_started") == 0
        finally:
            await a.client.close()
            await b.client.close()


async def test_disconnect_during_countdown_cancels(base_url):
    async with httpx.AsyncClient(base_url=base_url, timeout=20) as http:
        a, b = await register(http), await register(http)
        try:
            await a.client.connect(base_url, a.token)
            await b.client.connect(base_url, b.token)
            code = (await a.client.call("create_room"))["room_code"]
            assert (await b.client.call("join_room", {"room_code": code}))["ok"]
            assert (await a.client.call("toggle_ready", {"ready": True}))["ok"]
            assert (await b.client.call("toggle_ready", {"ready": True}))["ok"]
            await a.client.wait("match_countdown")
            await b.client.sio.disconnect()
            _, cancelled = await a.client.wait("countdown_cancelled", timeout=5)
            assert cancelled["reason"] == "channel_lost"
        finally:
            await a.client.close()
            await b.client.close()


async def test_register_creates_in_memory_guest_without_database_row(base_url):
    """/api/register is an alias of guest creation: a token and an in-memory profile, no DB row."""
    from app.config import Settings
    from app.repositories.db import create_pool

    async with httpx.AsyncClient(base_url=base_url, timeout=20) as http:
        g = await register_guest(http)
        me = await http.get("/api/me", headers=g.headers)
        assert me.status_code == 200 and me.json()["account"] == "guest"
        assert me.json()["coin_balance"] == 300 and g.player_id.startswith("guest-")
        st = (await http.get("/api/stats", headers=g.headers)).json()
        assert st["guest"] is True and st["matches_played"] == 0
        assert (await http.get("/api/matches", headers=g.headers)).json() == {"matches": [], "guest": True}
        assert (await http.post("/api/auth/guest/end", headers=g.headers)).json() == {"ok": True}
        assert (await http.get("/api/me", headers=g.headers)).status_code == 401  # guest is gone
    pool = await create_pool(Settings().DATABASE_URL, min_size=1, max_size=1)
    try:
        async with pool.acquire() as c:
            n = await c.fetchval("SELECT count(*) FROM players WHERE username = $1", g.username)
    finally:
        await pool.close()
    assert n == 0
