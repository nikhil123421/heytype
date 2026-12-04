"""Back up / pre-check / verify around migration 0007 (task 35.3).

Usage (from backend/):
    python scripts/backup_0007.py precheck   # migration status + CHECK constraint names
    python scripts/backup_0007.py backup     # export to backend/.backups/<ts>_pre_0007.json
    python scripts/backup_0007.py verify [backup.json]

Prints only counts, constraint names and status. Never prints DATABASE_URL.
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
ROSTER = {
    "PHANTOM_FINGERS": (50, 5), "SHADOW_FLICKER": (50, 6), "SUDDEN_SHIFT": (50, 7),
    "DOUBLE_TAP_CURSE": (75, 6), "MIRROR_CURSE": (75, 5), "BACKSPACE_BAN": (75, 5),
    "EXORCISM": (75, None), "IRON_WILL": (75, 8), "BLOOD_TAX": (100, 6),
    "ADRENALINE_RUSH": (100, 5),
}


async def _export(conn) -> dict:
    affected = await conn.fetch(
        "SELECT DISTINCT player_id FROM inventory WHERE power IN ('FLIP_CURSE','FOG_OF_FEAR')"
    )
    ids = [r["player_id"] for r in affected]
    inv = await conn.fetch(
        "SELECT player_id, power, charges FROM inventory WHERE player_id = ANY($1::uuid[]) "
        "AND power IN ('FLIP_CURSE','FOG_OF_FEAR','MIRROR_CURSE','SHADOW_FLICKER') "
        "ORDER BY player_id, power",
        ids,
    )
    pur = await conn.fetch("SELECT power, count(*) AS n FROM purchases GROUP BY power ORDER BY power")
    cfg = await conn.fetch(
        "SELECT key, value::text AS value FROM app_config "
        "WHERE key LIKE 'price.%' OR key LIKE 'duration.%' ORDER BY key"
    )
    return {
        "inventory": [{"player_id": str(r["player_id"]), "power": r["power"], "charges": r["charges"]} for r in inv],
        "purchases_by_power": {r["power"]: r["n"] for r in pur},
        "app_config": {r["key"]: json.loads(r["value"]) for r in cfg},
        "affected_players": len(ids),
    }


async def _run(cmd: str, arg: str | None) -> int:
    settings = Settings()
    settings.validate_required()
    pool = await create_pool(settings.DATABASE_URL, max_size=2)
    try:
        async with pool.acquire() as conn:
            if cmd == "precheck":
                has = await conn.fetchval("SELECT to_regclass('public.schema_migrations') IS NOT NULL")
                done = [r["filename"] for r in await conn.fetch("SELECT filename FROM schema_migrations ORDER BY 1")] if has else []
                print("recorded migrations:", done)
                print("0007 recorded:", any(f.startswith("0007") for f in done))
                rows = await conn.fetch(
                    "SELECT conrelid::regclass::text AS tbl, conname FROM pg_constraint "
                    "WHERE contype='c' AND conrelid IN ('inventory'::regclass,'purchases'::regclass) "
                    "ORDER BY 1,2"
                )
                for r in rows:
                    print(f"constraint {r['tbl']}.{r['conname']}")
            elif cmd == "backup":
                data = await _export(conn)
                BACKUP_DIR.mkdir(exist_ok=True)
                ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
                path = BACKUP_DIR / f"{ts}_pre_0007.json"
                path.write_text(json.dumps(data, indent=2), encoding="utf-8")
                print("backup:", path)
                print(f"inventory rows={len(data['inventory'])} affected_players={data['affected_players']} "
                      f"purchase_groups={len(data['purchases_by_power'])} config_rows={len(data['app_config'])}")
            elif cmd == "verify":
                path = Path(arg) if arg else sorted(BACKUP_DIR.glob("*_pre_0007.json"))[-1]
                old = json.loads(path.read_text(encoding="utf-8"))
                ok = True

                def check(name: str, cond: bool, detail: str) -> None:
                    nonlocal ok
                    ok &= cond
                    print(f"{'PASS' if cond else 'FAIL'}  {name:<42} {detail}")

                legacy = await conn.fetchval(
                    "SELECT count(*) FROM inventory WHERE power IN ('FLIP_CURSE','FOG_OF_FEAR')")
                check("no legacy inventory rows", legacy == 0, f"count={legacy}")

                before: dict[str, dict[str, int]] = {}
                for r in old["inventory"]:
                    before.setdefault(r["player_id"], {})[r["power"]] = r["charges"]
                ids = list(before)
                now: dict[str, dict[str, int]] = {}
                for r in await conn.fetch(
                    "SELECT player_id, power, charges FROM inventory WHERE player_id = ANY($1::uuid[]) "
                    "AND power IN ('MIRROR_CURSE','SHADOW_FLICKER')", ids):
                    now.setdefault(str(r["player_id"]), {})[r["power"]] = r["charges"]
                bad_m = bad_s = 0
                for pid, b in before.items():
                    n = now.get(pid, {})
                    if n.get("MIRROR_CURSE", 0) != min(99, b.get("MIRROR_CURSE", 0) + b.get("FLIP_CURSE", 0)):
                        bad_m += 1
                    if n.get("SHADOW_FLICKER", 0) != min(99, b.get("SHADOW_FLICKER", 0) + b.get("FOG_OF_FEAR", 0)):
                        bad_s += 1
                check("MIRROR_CURSE = min(99, mirror+flip)", bad_m == 0, f"players={len(before)} mismatches={bad_m}")
                check("SHADOW_FLICKER = min(99, shadow+fog)", bad_s == 0, f"players={len(before)} mismatches={bad_s}")

                pur = {r["power"]: r["n"] for r in await conn.fetch(
                    "SELECT power, count(*) AS n FROM purchases GROUP BY power")}
                check("purchases counts unchanged", pur == old["purchases_by_power"],
                      f"groups={len(pur)} total={sum(pur.values())}")

                cfg = {r["key"]: json.loads(r["value"]) for r in await conn.fetch(
                    "SELECT key, value::text AS value FROM app_config "
                    "WHERE key LIKE 'price.%' OR key LIKE 'duration.%'")}
                expect: dict[str, int] = {}
                for p, (price, dur) in ROSTER.items():
                    expect[f"price.{p}"] = price
                    if dur is not None:
                        expect[f"duration.{p}"] = dur
                wrong = [k for k, v in expect.items() if cfg.get(k) != v]
                check("roster price/duration keys correct", not wrong,
                      f"expected={len(expect)} wrong_or_missing={len(wrong)}")
                old_keys = [k for k in cfg if k.endswith(("FLIP_CURSE", "FOG_OF_FEAR"))]
                check("old config keys gone", not old_keys, f"remaining={len(old_keys)}")
                extra = [k for k in cfg if k not in expect and k not in old["app_config"]]
                check("no unexpected new price/duration keys", not extra, f"extra={len(extra)}")
                print("RESULT:", "OK" if ok else "FAILED")
                return 0 if ok else 1
            else:
                print("unknown command", file=sys.stderr)
                return 2
    finally:
        await pool.close()
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(_run(sys.argv[1] if len(sys.argv) > 1 else "", sys.argv[2] if len(sys.argv) > 2 else None)))
