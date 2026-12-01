"""End-to-end public matchmaking integration tests (task 19.10, Requirement 42).

Needs the real database (``HEXTYPE_INTEGRATION_DB=1``). Starts its own uvicorn
process on a free port and drives it with real python-socketio clients. All
players use the ``e2e_`` username prefix and are removed again at the end.

Requirements: 42.1-42.22.
"""

from __future__ import annotations

import asyncio
import time
import uuid
from typing import Any

import httpx
import pytest

from .test_e2e_socketio import (
    Client,
    Player,
    _free_port,
    purge_e2e_players,
    start_server,
    wait_ready,
)

try:  # the timed integration helpers (short matches via the test override) return in 22.11
    from .test_e2e_socketio import MATCH_DURATION
except ImportError:  # Temporary skip (task 22.1)
    pytest.skip("restored in task 22.11", allow_module_level=True)

pytestmark = pytest.mark.integration

KEY_INTERVAL = 0.045


async def register(http: httpx.AsyncClient) -> Player:
    """Register an e2e_ player; waits out the 10-per-60 s registration limit (Req 35.6)."""
    for _ in range(20):
        username = "e2e_" + uuid.uuid4().hex[:8]
        r = await http.post("/api/register", json={"username": username})
        if r.status_code == 429:
            await asyncio.sleep(5)
            continue
        assert r.status_code == 201, r.status_code
        return Player(username, r.json())
    raise AssertionError("registration stayed rate limited")


# ----------------------------------------------------------------- helpers


@pytest.fixture(scope="module")
def base_url(tmp_path_factory):
    import subprocess

    port = _free_port()
    log_path = tmp_path_factory.mktemp("e2e_mm") / "server.log"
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


async def connect(p: Player, base: str) -> Player:
    await p.client.connect(base, p.token)
    return p


async def close_all(*players: Player) -> None:
    for p in players:
        await p.client.close()


async def type_text(p: Player, match_id: str, text: str, interval: float) -> None:
    for seq, ch in enumerate(text, start=1):
        ack = await p.client.call("keystroke", {
            "match_id": match_id, "event_id": uuid.uuid4().hex,
            "sequence_number": seq, "key": ch})
        assert ack.get("outcome") == "APPLIED", ack
        await asyncio.sleep(interval)


def status_is(status: str, reason: str | None = None):
    def pred(d: Any) -> bool:
        return d["status"] == status and (reason is None or d["reason"] == reason)
    return pred


async def pair(base: str, http: httpx.AsyncClient) -> tuple[Player, Player, dict, dict]:
    """Two fresh connected players, paired via find_match. Returns (a, b, found_a, found_b)."""
    a, b = await register(http), await register(http)
    await connect(a, base)
    await connect(b, base)
    ra = await a.client.call("find_match")
    assert ra["ok"] is True and ra["status"] == "SEARCHING", ra
    rb = await b.client.call("find_match")
    assert rb["ok"] is True, rb
    _, fa = await a.client.wait("match_found")
    _, fb = await b.client.wait("match_found")
    return a, b, fa, fb


# ------------------------------------------------------------ search basics


async def test_search_lifecycle_and_guards(base_url):
    """42.1, 42.3, 42.4, 42.5, 42.6, 42.7, 42.8, 42.19, 42.21."""
    t0 = time.monotonic()
    async with httpx.AsyncClient(base_url=base_url, timeout=20) as http:
        a = await register(http)
        try:
            await connect(a, base_url)
            # 42.21: every established channel is told IDLE / not_searching
            await a.client.wait("match_search_status", status_is("IDLE", "not_searching"), timeout=5)

            r1 = await a.client.call("find_match")
            assert r1["ok"] is True and r1["status"] == "SEARCHING", r1
            assert isinstance(r1["searching_since_ms"], int) and isinstance(r1["server_time_ms"], int)
            _, st = await a.client.wait("match_search_status", status_is("SEARCHING"))
            assert st["searching_since_ms"] == r1["searching_since_ms"]
            assert isinstance(st["server_time_ms"], int)

            # 42.3: repeated find_match keeps the original enqueue time
            await asyncio.sleep(0.2)
            r2 = await a.client.call("find_match")
            assert r2["ok"] is True and r2["searching_since_ms"] == r1["searching_since_ms"], r2

            # 42.5: create_room / join_room while searching
            cr = await a.client.call("create_room")
            assert cr["ok"] is False and cr["error_code"] == "already_searching", cr
            jr = await a.client.call("join_room", {"room_code": "ABCDEF"})
            assert jr["ok"] is False and jr["error_code"] == "already_searching", jr

            # 42.19: purchases are still allowed while searching
            buy = await http.post("/api/purchases", headers=a.headers, json={
                "purchase_id": uuid.uuid4().hex, "power": "FOG_OF_FEAR", "quantity": 1})
            assert buy.status_code == 200, buy.text
            sbuy = await a.client.call("purchase", {
                "purchase_id": uuid.uuid4().hex, "power": "FLIP_CURSE", "quantity": 1})
            # 100 start - 50 (HTTP) - 50 (socket) = 0, so this must succeed
            assert sbuy["ok"] is True and sbuy["coin_balance"] == 0, sbuy

            # 42.7 / 42.8: cancel, then repeated cancel is idempotent
            c1 = await a.client.call("cancel_match_search")
            assert c1["ok"] is True and c1["status"] == "IDLE", c1
            await a.client.wait("match_search_status", status_is("IDLE", "cancelled"))
            c2 = await a.client.call("cancel_match_search")
            assert c2["ok"] is True and c2["status"] == "IDLE", c2
            # no Queue_Entry left: create_room works now
            cr = await a.client.call("create_room")
            assert cr["ok"] is True, cr
        finally:
            await close_all(a)
    print(f"[search_lifecycle_and_guards] {time.monotonic() - t0:.2f}s")


async def test_disconnect_while_searching_removes_entry(base_url):
    """42.9: no ghost entry; a later searcher is not paired with the absent player."""
    t0 = time.monotonic()
    async with httpx.AsyncClient(base_url=base_url, timeout=20) as http:
        a, b = await register(http), await register(http)
        try:
            await connect(a, base_url)
            await connect(b, base_url)
            assert (await a.client.call("find_match"))["ok"]
            await a.client.sio.disconnect()
            await asyncio.sleep(0.5)
            assert (await b.client.call("find_match"))["status"] == "SEARCHING"
            await asyncio.sleep(3.0)  # longer than the match-found delay
            assert b.client.count("match_found") == 0
            assert (await b.client.call("cancel_match_search"))["status"] == "IDLE"
        finally:
            await close_all(a, b)
    print(f"[disconnect_while_searching] {time.monotonic() - t0:.2f}s")


async def test_event_rate_limit(base_url):
    """42.20: 10 find/cancel events per 60 s per Player."""
    t0 = time.monotonic()
    async with httpx.AsyncClient(base_url=base_url, timeout=20) as http:
        a = await register(http)
        try:
            await connect(a, base_url)
            for _ in range(10):
                r = await a.client.call("cancel_match_search")
                assert r["ok"] is True, r
            r = await a.client.call("find_match")
            assert r["ok"] is False and r["error_code"] == "rate_limited", r
            r = await a.client.call("cancel_match_search")
            assert r["ok"] is False and r["error_code"] == "rate_limited", r
        finally:
            await close_all(a)
    print(f"[event_rate_limit] {time.monotonic() - t0:.2f}s")


# ---------------------------------------------------- pairing / match-found


async def test_pairing_match_found_and_guards(base_url):
    """42.10-42.13, 42.15, 42.2, 42.4 and room_state.matchmade."""
    t0 = time.monotonic()
    async with httpx.AsyncClient(base_url=base_url, timeout=20) as http:
        a, b, fa, fb = await pair(base_url, http)
        c = await register(http)
        try:
            assert fa["room_code"] == fb["room_code"]
            assert fa["opponent_username"] == b.username and fb["opponent_username"] == a.username
            assert fa["match_found_delay_seconds"] == 2
            assert fa["countdown_starts_at_ms"] > fa["server_time_ms"]
            code = fa["room_code"]
            _, rs = await a.client.wait("room_state")
            assert rs["matchmade"] is True and rs["room_code"] == code
            assert {m["player_id"] for m in rs["members"]} == {a.player_id, b.player_id}
            assert rs.get("host_id", a.player_id) == a.player_id  # earlier entry is Host

            # 42.2: find_match inside a Room
            r = await a.client.call("find_match")
            assert r["ok"] is False and r["error_code"] == "already_in_room", r
            assert r.get("room_code") == code

            # 42.15: a third player cannot join the matchmade Room by its code
            await connect(c, base_url)
            j = await c.client.call("join_room", {"room_code": code})
            assert j["ok"] is False and j["error_code"] == "room_not_found", j
            j = await c.client.call("join_room", {"room_code": code.lower()})
            assert j["ok"] is False and j["error_code"] == "room_not_found", j

            # 42.13: countdown starts by itself, no Ready action
            await a.client.wait("match_countdown", timeout=8)
            await b.client.wait("match_countdown", timeout=8)
            assert a.client.count("match_countdown") == 1
        finally:
            await close_all(a, b, c)
    print(f"[pairing_match_found_and_guards] {time.monotonic() - t0:.2f}s")


@pytest.mark.parametrize("how", ["leave", "disconnect"])
async def test_opponent_gone_during_match_found_delay_requeues(base_url, how):
    """42.14: remaining player is re-queued with the original enqueue time."""
    t0 = time.monotonic()
    async with httpx.AsyncClient(base_url=base_url, timeout=20) as http:
        a = await register(http)
        b = await register(http)
        c = await register(http)
        try:
            await connect(a, base_url)
            await connect(b, base_url)
            first = await a.client.call("find_match")
            await asyncio.sleep(0.2)
            assert (await b.client.call("find_match"))["ok"]
            i, found = await a.client.wait("match_found")
            await b.client.wait("match_found")
            if how == "leave":
                assert (await b.client.call("leave_room"))["ok"] is True
            else:
                await b.client.sio.disconnect()
            _, st = await a.client.wait(
                "match_search_status", status_is("SEARCHING", "opponent_left"), start=i, timeout=5)
            assert st["searching_since_ms"] == first["searching_since_ms"]
            # the Room is gone: its code is dead, no countdown fires
            await asyncio.sleep(2.5)
            assert a.client.count("match_countdown") == 0
            # the departed player holds no Queue_Entry: a newcomer pairs with A, not B
            await connect(c, base_url)
            assert (await c.client.call("find_match"))["ok"]
            _, f2 = await a.client.wait("match_found", start=i + 1)
            _, f3 = await c.client.wait("match_found")
            assert f2["room_code"] == f3["room_code"] != found["room_code"]
            assert f2["opponent_username"] == c.username and f3["opponent_username"] == a.username
            assert b.client.count("match_found") == 1
        finally:
            await close_all(a, b, c)
    print(f"[opponent_gone_{how}] {time.monotonic() - t0:.2f}s")


# --------------------------------------------------------------- full flow


async def test_full_matchmade_flow_results_rematch_and_find_new_match(base_url):
    """42.12, 42.13, 42.16-42.18: race, rewards equal to a private Room, rematch, re-pair."""
    t0 = time.monotonic()
    marks: dict[str, float] = {}

    def mark(label: str) -> None:
        marks[label] = round(time.monotonic() - t0, 2)
        print(f"[full_flow {marks[label]:6.2f}s] {label}")

    async with httpx.AsyncClient(base_url=base_url, timeout=30) as http:
        a, b, fa, fb = await pair(base_url, http)
        try:
            mark("paired")
            code = fa["room_code"]
            _, cd = await a.client.wait("match_countdown", timeout=8)
            await b.client.wait("match_countdown", timeout=8)
            match_id, passage = cd["match_id"], cd["passage_text"]
            mark("auto_countdown")
            await a.client.wait("match_started", timeout=10)
            await b.client.wait("match_started", timeout=10)
            mark("started")

            # timed race (43.1): A types 40 chars, B 20; nobody Finishes, the Match closes at the deadline
            _, started = await a.client.wait("match_started", timeout=10)
            await b.client.wait("match_started", timeout=10)
            t_started = a.client.events[a.client.events.index(next(
                e for e in a.client.events if e[1] == "match_started"))][0]
            await asyncio.gather(
                type_text(a, match_id, passage[:40], KEY_INTERVAL),
                type_text(b, match_id, passage[:20], KEY_INTERVAL),
            )
            mark("both_typed")
            i_res, res = await a.client.wait("match_results", timeout=MATCH_DURATION + 10)
            closed_after = a.client.events[i_res][0] - t_started
            assert MATCH_DURATION - 0.5 <= closed_after <= MATCH_DURATION + 1.5, closed_after
            iw, win = await a.client.wait("winner_declared")
            assert iw < i_res and win["player_id"] == a.player_id
            assert a.client.count("player_finished") == 0
            late = await a.client.call("keystroke", {
                "match_id": match_id, "event_id": uuid.uuid4().hex,
                "sequence_number": 41, "key": passage[40]})
            assert late.get("reason") == "MATCH_CLOSED", late
            assert res["match_id"] == match_id and res["winner_id"] == a.player_id
            assert res["match_duration_seconds"] == MATCH_DURATION
            rows = {r["player_id"]: r for r in res["players"]}
            assert rows[a.player_id]["rank"] == 1 and rows[b.player_id]["rank"] == 2
            assert rows[a.player_id]["result"] == "FINISHED" and rows[b.player_id]["result"] == "FINISHED"
            assert rows[a.player_id]["correct_chars"] == 40 and rows[b.player_id]["correct_chars"] == 20
            assert rows[a.player_id]["score"] == 48.0 and rows[b.player_id]["score"] == 24.0
            assert rows[a.player_id]["accuracy"] == 100.0
            mark("results")

            # rewards identical to a private Room (42.18) under the 10 net WPM rule (43.12):
            # Winner 10 + 25 + 15 = 50; runner-up 10 + 15 = 25; coins_capped present and false
            _, paid = await a.client.wait(
                "match_results",
                lambda d: all(r["coins_granted"] is not None for r in d["players"]),
                timeout=40)
            prows = {r["player_id"]: r for r in paid["players"]}
            assert prows[a.player_id]["coins_granted"] == 50, prows[a.player_id]
            assert prows[b.player_id]["coins_granted"] == 25, prows[b.player_id]
            assert prows[a.player_id]["coins_capped"] is False
            assert prows[b.player_id]["coins_capped"] is False
            hist = (await http.get("/api/matches?limit=20", headers=a.headers)).json()["matches"]
            assert hist[0]["placement"] == 1 and hist[0]["coins_granted"] == 50
            assert hist[0]["player_count"] == 2
            me = await http.get("/api/me", headers=b.headers)
            assert me.json()["coin_balance"] == 125
            st = (await http.get("/api/stats", headers=a.headers)).json()
            assert st["matches_played"] == 1 and st["wins"] == 1
            mark("rewards_verified")

            # 42.16: rematch returns to LOBBY with the normal Ready rules (no auto start)
            assert (await a.client.call("request_rematch"))["ok"] is True
            i, _ = await a.client.wait("room_returned_to_lobby", timeout=10)
            _, lobby = await a.client.wait(
                "room_state", lambda d: d["room_state"] == "LOBBY", start=i)
            assert lobby["room_code"] == code and lobby["matchmade"] is True
            assert all(m["ready"] is False for m in lobby["members"])
            before = a.client.count("match_countdown")
            assert (await a.client.call("toggle_ready", {"ready": True}))["ok"]
            await asyncio.sleep(3.0)
            assert a.client.count("match_countdown") == before  # needs B Ready too
            assert (await b.client.call("toggle_ready", {"ready": True}))["ok"]
            deadline = time.monotonic() + 8
            while a.client.count("match_countdown") == before and time.monotonic() < deadline:
                await asyncio.sleep(0.05)
            assert a.client.count("match_countdown") == before + 1
            # B un-readies -> cancelled back to LOBBY
            assert (await b.client.call("toggle_ready", {"ready": False}))["ok"]
            await a.client.wait("countdown_cancelled", timeout=5)
            mark("rematch_ready_rules")

            # 42.17: "Find new match" = leave_room then find_match, then a second pairing
            old_a = a.client.count("match_found")
            for p in (a, b):
                assert (await p.client.call("leave_room"))["ok"] is True
                r = await p.client.call("find_match")
                assert r["ok"] is True and r["status"] == "SEARCHING", r
            await a.client.wait("match_found", pred=lambda d: d["room_code"] != code, timeout=8)
            _, f2 = await b.client.wait(
                "match_found", pred=lambda d: d["room_code"] != code, timeout=8)
            assert a.client.count("match_found") == old_a + 1
            assert f2["opponent_username"] == a.username
            mark("second_pairing")
        finally:
            await close_all(a, b)
    print(f"[full_flow] total {time.monotonic() - t0:.2f}s")


# ------------------------------------------------------- reconnect / restart


async def test_reconnect_reports_not_searching(base_url):
    """42.9, 42.21: a reconnecting client is told it is no longer searching."""
    async with httpx.AsyncClient(base_url=base_url, timeout=20) as http:
        a = await register(http)
        try:
            await connect(a, base_url)
            assert (await a.client.call("find_match"))["status"] == "SEARCHING"
            await a.client.sio.disconnect()
            await asyncio.sleep(0.5)
            a.client = Client()
            await connect(a, base_url)
            await a.client.wait("match_search_status", status_is("IDLE", "not_searching"), timeout=5)
            # the entry is gone: find_match starts a fresh search
            r = await a.client.call("find_match")
            assert r["ok"] is True and r["status"] == "SEARCHING"
            assert (await a.client.call("cancel_match_search"))["status"] == "IDLE"
        finally:
            await close_all(a)


async def test_restart_loses_queue_and_reports_not_searching(tmp_path):
    """42.22: after a process restart the queue is empty and clients get IDLE/not_searching."""
    import subprocess

    port = _free_port()
    base = f"http://127.0.0.1:{port}"
    proc = start_server(port, tmp_path / "s1.log")
    proc2 = None
    a = None
    try:
        wait_ready(base, proc)
        async with httpx.AsyncClient(base_url=base, timeout=20) as http:
            a = await register(http)
            await connect(a, base)
            assert (await a.client.call("find_match"))["status"] == "SEARCHING"
            await a.client.close()
            proc.terminate()
            proc.wait(timeout=20)
            proc2 = start_server(port, tmp_path / "s2.log")
            wait_ready(base, proc2)
            a.client = Client()
            await connect(a, base)
            await a.client.wait("match_search_status", status_is("IDLE", "not_searching"), timeout=5)
            r = await a.client.call("find_match")
            assert r["ok"] is True and r["status"] == "SEARCHING"
            # still alone: nobody pairs with the lost entry
            await asyncio.sleep(2.5)
            assert a.client.count("match_found") == 0
    finally:
        if a is not None:
            await a.client.close()
        for p in (proc, proc2):
            if p is not None and p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    p.kill()
        await purge_e2e_players()
