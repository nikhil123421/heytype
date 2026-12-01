"""End-to-end Socket.IO + HTTP integration tests (task 17.1).

Needs the real database (``HEXTYPE_INTEGRATION_DB=1``): the test starts its own
uvicorn process on a free port (the app reads the repo ``.env`` itself) and
drives it with two real python-socketio clients over WebSocket. All players are
created with the ``e2e_`` username prefix and removed again at the end.

Covers: handshake rejection (no token / bad token), create -> join -> ready ->
countdown -> race -> power -> finish -> results (+ reward payment) -> rematch,
resync (+ its rate limit) and countdown cancellation.

Requirements: 7.1, 7.5, 9.7, 24.1, 26.5, 35.2, 36.16, 40.5.
"""

from __future__ import annotations

import asyncio
import os
import socket
import subprocess
import sys
import time
import uuid
from pathlib import Path
from typing import Any, Callable, Optional

import httpx
import pytest
import socketio

pytestmark = pytest.mark.integration

BACKEND_DIR = Path(__file__).resolve().parents[2]
ORIGINS = "http://localhost:5173,http://127.0.0.1:5173"
KEY_INTERVAL = 0.045  # ~22 keys/s, under the 30/s token bucket refill


# ----------------------------------------------------------------- helpers


class Client:
    """A Socket.IO client that records every server event with a timestamp."""

    def __init__(self) -> None:
        self.sio = socketio.AsyncClient(reconnection=False)
        self.events: list[tuple[float, str, Any]] = []
        self.sio.on("*", self._on_any)

    async def _on_any(self, event: str, *args: Any) -> None:
        self.events.append((time.monotonic(), event, args[0] if args else None))

    async def connect(self, url: str, token: Optional[str]) -> None:
        auth = {"player_token": token} if token is not None else None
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


async def register(http: httpx.AsyncClient) -> Player:
    username = "e2e_" + uuid.uuid4().hex[:8]
    r = await http.post("/api/register", json={"username": username})
    assert r.status_code == 201, r.status_code
    return Player(username, r.json())


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_server(port: int, log_path: Path) -> subprocess.Popen:
    env = dict(os.environ)
    for k in ("HEXTYPE_ENV_FILE", "HEXTYPE_SKIP_DB", "DATABASE_URL", "TOKEN_HASH_KEY"):
        env.pop(k, None)  # the app reads the repo .env itself
    env["CORS_ORIGINS"] = ORIGINS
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
    """Delete every ``e2e_`` player and what they created (FK-safe order)."""
    from app.config import Settings
    from app.repositories.db import create_pool

    pool = await create_pool(Settings().DATABASE_URL, max_size=2)
    try:
        async with pool.acquire() as c:
            async with c.transaction():
                ids = [r["player_id"] for r in await c.fetch(
                    "SELECT player_id FROM players WHERE username_lower LIKE 'e2e\\_%'")]
                if not ids:
                    return 0
                mids = [r["match_id"] for r in await c.fetch(
                    "SELECT match_id FROM match_players GROUP BY match_id "
                    "HAVING bool_and(player_id = ANY($1::uuid[]))", ids)]
                await c.execute("DELETE FROM match_players WHERE match_id = ANY($1::uuid[])", mids)
                await c.execute("DELETE FROM match_players WHERE player_id = ANY($1::uuid[])", ids)
                await c.execute("DELETE FROM matches WHERE match_id = ANY($1::uuid[])", mids)
                await c.execute("DELETE FROM transaction_ledger WHERE player_id = ANY($1::uuid[])", ids)
                await c.execute("DELETE FROM purchases WHERE player_id = ANY($1::uuid[])", ids)
                await c.execute("DELETE FROM inventory WHERE player_id = ANY($1::uuid[])", ids)
                await c.execute("DELETE FROM players WHERE player_id = ANY($1::uuid[])", ids)
                return len(ids)
    finally:
        await pool.close()


@pytest.fixture(scope="module")
def base_url(tmp_path_factory):
    port = _free_port()
    log_path = tmp_path_factory.mktemp("e2e") / "server.log"
    proc = start_server(port, log_path)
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
    asyncio.run(purge_e2e_players())


# ------------------------------------------------------------- full flow


async def full_flow(base: str, log: Callable[[str], None] = lambda s: None) -> dict[str, Any]:
    """Two real clients race one Match end to end. Returns timings and results."""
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
            assert me.status_code == 200 and me.json()["coin_balance"] == 100
        shop = await http.get("/api/shop", headers=a.headers)
        assert shop.status_code == 200 and set(shop.json()["prices"]) == {
            "FLIP_CURSE", "DOUBLE_TAP_CURSE", "FOG_OF_FEAR", "PHANTOM_FINGERS"}
        mark("profile_and_shop")

        # c) purchase + idempotent replay
        pid = uuid.uuid4().hex
        body = {"purchase_id": pid, "power": "FOG_OF_FEAR", "quantity": 1}
        r1 = await http.post("/api/purchases", json=body, headers=a.headers)
        assert r1.status_code == 200, r1.text
        assert r1.json()["coin_balance"] == 50 and r1.json()["inventory"]["FOG_OF_FEAR"] == 1
        r2 = await http.post("/api/purchases", json=body, headers=a.headers)
        assert r2.status_code == 200 and r2.json()["coin_balance"] == 50
        assert r2.json()["inventory"]["FOG_OF_FEAR"] == 1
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
            assert (await a.client.call("toggle_ready", {"ready": True}))["ok"]
            assert (await b.client.call("toggle_ready", {"ready": True}))["ok"]
            mark("both_ready")
            _, cd_a = await a.client.wait("match_countdown")
            _, cd_b = await b.client.wait("match_countdown")
            assert cd_a["passage_text"] == cd_b["passage_text"]
            assert cd_a["match_id"] == cd_b["match_id"]
            match_id, passage = cd_a["match_id"], cd_a["passage_text"]
            assert 150 <= len(passage) <= 300
            mark("countdown_received")
            await a.client.wait("match_started", timeout=10)
            await b.client.wait("match_started", timeout=10)
            mark("match_started")

            # resync (36.16) and its 1/s limit (40.5)
            rs = await b.client.call("resync", {"match_id": match_id})
            assert rs["ok"] is True and rs["typed_buffer"] == [] and rs["last_consumed_sequence"] == 0
            rs2 = await b.client.call("resync", {"match_id": match_id})
            assert rs2["ok"] is False and rs2["error_code"] == "rate_limited"
            mark("resync_and_limit")

            # e) power activation A -> B
            act = await a.client.call("activate_power", {
                "match_id": match_id, "activation_request_id": uuid.uuid4().hex,
                "power": "FOG_OF_FEAR", "target_player_id": b.player_id})
            assert act["ok"] is True, act
            _, eff = await b.client.wait("effect_started")
            assert eff["power"] == "FOG_OF_FEAR" and eff["target_id"] == b.player_id
            await a.client.wait("effect_started")
            inv = await http.get("/api/inventory", headers=a.headers)
            assert inv.json()["inventory"].get("FOG_OF_FEAR", 0) == 0
            mark("power_activated")

            # f) typing: B a few chars, A the whole passage
            lat: list[float] = []

            async def type_chars(p: Player, text: str) -> None:
                for seq, ch in enumerate(text, start=1):
                    t = time.monotonic()
                    ack = await p.client.call("keystroke", {
                        "match_id": match_id, "event_id": uuid.uuid4().hex,
                        "sequence_number": seq, "key": ch})
                    lat.append(time.monotonic() - t)
                    assert "outcome" in ack, ack
                    assert ack["outcome"] == "APPLIED", ack
                    await asyncio.sleep(KEY_INTERVAL)

            await type_chars(b, passage[:5])
            await type_chars(a, passage)
            mark("a_typed_full_passage")
            lat.sort()
            out["keystroke_ack_p95_ms"] = round(lat[int(len(lat) * 0.95) - 1] * 1000, 1)
            out["keystroke_ack_max_ms"] = round(lat[-1] * 1000, 1)
            _, fin = await a.client.wait("player_finished")
            assert fin["player_id"] == a.player_id
            await b.client.wait("player_finished")
            _, win = await a.client.wait("winner_declared")
            assert win["player_id"] == a.player_id
            _, win = await b.client.wait("winner_declared")
            assert win["player_id"] == a.player_id
            assert a.client.count("progress_update") > 0 and b.client.count("progress_update") > 0
            late = await a.client.call("keystroke", {
                "match_id": match_id, "event_id": uuid.uuid4().hex,
                "sequence_number": len(passage) + 1, "key": "x"})
            assert late.get("reason") == "PLAYER_FINISHED", late
            mark("finish_and_winner")
            await b.client.wait("effect_expired", timeout=15)
            mark("effect_expired")

            # B leaves: no active players remain, so the Match closes at once (9.7)
            left = await b.client.call("leave_room")
            assert left["ok"] is True, left
            _, res = await a.client.wait("match_results", timeout=45)
            assert res["match_id"] == match_id and res["winner_id"] == a.player_id
            ranks = {row["player_id"]: row for row in res["players"]}
            assert ranks[a.player_id]["rank"] == 1 and ranks[a.player_id]["result"] == "FINISHED"
            assert ranks[b.player_id]["result"] == "DNF"
            mark("match_results")

            # reward payment: poll history until coins appear (26.x)
            hist: list[dict[str, Any]] = []
            for _ in range(60):
                h = await http.get("/api/matches?limit=20", headers=a.headers)
                hist = h.json()["matches"]
                if hist and hist[0]["coins_granted"] > 0:
                    break
                await asyncio.sleep(0.5)
            assert hist and hist[0]["placement"] == 1 and hist[0]["result"] == "FINISHED"
            assert hist[0]["coins_granted"] == 50, hist[0]
            assert hist[0]["player_count"] == 2
            mark("coins_granted_visible")
            filled = [e for e in a.client.events if e[1] == "match_results"
                      and all(r["coins_granted"] is not None for r in e[2]["players"])]
            out["match_results_with_coins_event"] = bool(filled)
            hb = await http.get("/api/matches?limit=20", headers=b.headers)
            assert hb.json()["matches"][0]["coins_granted"] == 0
            me = await http.get("/api/me", headers=a.headers)
            assert me.json()["coin_balance"] == 100  # 100 - 50 purchase + 50 rewards

            # g) statistics
            st = (await http.get("/api/stats", headers=a.headers)).json()
            assert st["matches_played"] == 1 and st["wins"] == 1, st
            assert st["total_coins_earned"] == 50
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


async def test_full_match_flow(base_url):
    result = await full_flow(base_url, log=lambda s: print(s))
    assert result["keystroke_ack_p95_ms"] < 250  # Req 33.5 / 36.10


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
