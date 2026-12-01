"""Delete every ``e2e_`` test player and what they created; print the remaining count.

Run with the backend venv python. The database URL is read by the backend's own
Settings (repo .env) and never printed. Mirrors purge_e2e_players() in
backend/tests/integration/test_e2e_socketio.py.
"""
import asyncio
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[3] / "backend"
sys.path.insert(0, str(BACKEND_DIR))


async def purge() -> int:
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


if __name__ == "__main__":
    remaining = asyncio.run(purge())
    print(f"e2e_ players remaining: {remaining}")
    sys.exit(0 if remaining == 0 else 1)
