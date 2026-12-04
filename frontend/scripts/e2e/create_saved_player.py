"""Create one SAVED ``e2e_`` player (what a Google sign-in would create) and print ``username<TAB>token``.

Run with the backend venv python; spawned by tests/e2e/savedPlayer.ts, which parses stdout and never
logs it. ``/api/register`` makes in-memory guests, so specs that need stored history/stats use this.
The database URL is read by the backend's own Settings (repo .env) and never printed. Mirrors
register() in backend/tests/integration/test_e2e_socketio.py; cleanup_players.py deletes the row.
"""
import asyncio
import sys
import uuid
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[3] / "backend"
sys.path.insert(0, str(BACKEND_DIR))

STARTING_BALANCE = 400  # matches E2E_CONFIG_OVERRIDES['reward.starting_balance']


async def create() -> tuple[str, str]:
    from app.config import Settings
    from app.domain.ids import generate_token
    from app.repositories import players_repo
    from app.repositories.db import create_pool
    from app.services.auth_service import hash_token

    settings = Settings()
    username = "e2e_" + uuid.uuid4().hex[:8]
    token = generate_token()
    pool = await create_pool(settings.DATABASE_URL, min_size=1, max_size=1)
    try:
        async with pool.acquire() as c:
            async with c.transaction():
                await players_repo.create_player_with_starting_balance(
                    c, username, hash_token(token, settings.TOKEN_HASH_KEY), STARTING_BALANCE
                )
    finally:
        await pool.close()
    return username, token


if __name__ == "__main__":
    name, tok = asyncio.run(create())
    sys.stdout.write(f"{name}\t{tok}\n")
