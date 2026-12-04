"""Back up / verify app_config price.* and reward.* around migration 0008.

Usage (from backend/):
    python scripts/backup_0008.py backup   # export to backend/.backups/<ts>_pre_0008.json
    python scripts/backup_0008.py verify   # check the migrated values and columns

Prints only keys, values and counts. Never prints DATABASE_URL.
"""

from __future__ import annotations

import asyncio
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

from app.config import Settings  # noqa: E402
from app.repositories.db import create_pool  # noqa: E402

BACKUP_DIR = BACKEND / ".backups"
EXPECTED = {
    "price.PHANTOM_FINGERS": 100, "price.SHADOW_FLICKER": 100, "price.SUDDEN_SHIFT": 100,
    "price.DOUBLE_TAP_CURSE": 150, "price.MIRROR_CURSE": 150, "price.BACKSPACE_BAN": 150,
    "price.EXORCISM": 150, "price.IRON_WILL": 150, "price.BLOOD_TAX": 200,
    "price.ADRENALINE_RUSH": 200,
    "reward.starting_balance": 300, "reward.participation": 40, "reward.win": 120,
    "reward.accuracy_bonus": 40, "reward.cap": 600,
    "reward.ai.EASY.participation": 3, "reward.ai.EASY.win": 8, "reward.ai.EASY.accuracy_bonus": 3,
    "reward.ai.MEDIUM.participation": 5, "reward.ai.MEDIUM.win": 15,
    "reward.ai.MEDIUM.accuracy_bonus": 5,
    "reward.ai.HARD.participation": 8, "reward.ai.HARD.win": 25, "reward.ai.HARD.accuracy_bonus": 8,
    "reward.ai_cap": 75,
}


async def _config(conn) -> dict:
    rows = await conn.fetch(
        "SELECT key, value::text AS value FROM app_config "
        "WHERE key LIKE 'price.%' OR key LIKE 'reward.%' ORDER BY key"
    )
    return {r["key"]: json.loads(r["value"]) for r in rows}


async def _run(cmd: str) -> int:
    settings = Settings()
    settings.validate_required()
    pool = await create_pool(settings.DATABASE_URL, max_size=2)
    try:
        async with pool.acquire() as conn:
            cfg = await _config(conn)
            if cmd == "backup":
                BACKUP_DIR.mkdir(exist_ok=True)
                ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
                path = BACKUP_DIR / f"{ts}_pre_0008.json"
                path.write_text(json.dumps({"app_config": cfg}, indent=2), encoding="utf-8")
                print("backup:", path)
                print(f"config_rows={len(cfg)}")
                return 0
            if cmd == "verify":
                wrong = {k: cfg.get(k) for k, v in EXPECTED.items() if cfg.get(k) != v}
                for k in sorted(EXPECTED):
                    print(f"{k} = {cfg.get(k)}")
                cols = await conn.fetch(
                    "SELECT column_name FROM information_schema.columns "
                    "WHERE table_name = 'matches' AND column_name IN ('mode','ai_difficulty')"
                )
                modes = await conn.fetch("SELECT mode, count(*) AS n FROM matches GROUP BY mode")
                print("matches columns:", sorted(r["column_name"] for r in cols))
                print("matches by mode:", {r["mode"]: r["n"] for r in modes})
                print(f"expected={len(EXPECTED)} wrong_or_missing={len(wrong)}")
                ok = not wrong and len(cols) == 2
                print("RESULT:", "OK" if ok else "FAILED")
                return 0 if ok else 1
            print("unknown command", file=sys.stderr)
            return 2
    finally:
        await pool.close()


if __name__ == "__main__":
    sys.exit(asyncio.run(_run(sys.argv[1] if len(sys.argv) > 1 else "")))
