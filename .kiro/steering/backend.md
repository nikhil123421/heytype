---
inclusion: fileMatch
fileMatchPattern: "backend/**"
---

# Backend conventions

## Running things (PowerShell, from `backend/`)

Always clear inherited env first, so tests never hit the real database by accident:

```powershell
Remove-Item Env:DATABASE_URL,Env:TOKEN_HASH_KEY,Env:HEXTYPE_SKIP_DB,Env:CORS_ORIGINS,Env:HEXTYPE_ENV_FILE,Env:HEXTYPE_INTEGRATION_DB -ErrorAction SilentlyContinue
```

- Hermetic suite: `.\.venv\Scripts\python.exe -m pytest -q -p no:warnings -p no:cacheprovider` (no `--timeout`; pytest-timeout is not installed)
- Integration suite (real Supabase DB): set `$env:HEXTYPE_INTEGRATION_DB='1'` and add `-m integration`; remove the variable afterwards. It must end with 0 `e2e_` players.
- Migrations: `.\.venv\Scripts\python.exe -m app.repositories.db migrate`
- Local server: `.\.venv\Scripts\python.exe -m uvicorn app.main:asgi_app --host 127.0.0.1 --port 8010` (no auto-reload: restart after code changes)
- Drive C: is nearly full on this machine: set `$env:TEMP` and `$env:TMP` to a folder on D: for long runs.

## Architecture rules

- Layers: `domain/` (pure, no I/O) -> `services/` -> `realtime/` handlers and `api/` routes; `repositories/` own all SQL. Keep business rules in `domain/` so they can be property-tested.
- Every Room has one queue and one worker. Keystrokes, activations and the match deadline go through it, in order. Never mutate match state outside the worker.
- Keystroke pipeline steps S1-S11 and the activation validation order (a)-(l) are fixed by the spec. Rejections never mutate state.
- Compact keystroke acks carry `buffer_length`, `tail` (64 entries) and `buffer_digest` (CRC-32, one byte per entry, phantom = 0x00). Any buffer change (Backspace, Blood Tax) must keep the CRC prefix stack consistent.
- Prices, rewards and durations come from `GameConfig` / `app_config`, never hardcoded.
- Socket.IO payload changes are additive; the frontend depends on the shapes in `design.md`.
- Parameterized SQL only. Use `-p no:cacheprovider` and the `e2e_` prefix in tests.

## Tests

- Property tests use Hypothesis, one property per file: `tests/unit/test_prop_<NN>_<name>.py`, headed `# Feature: hextype-mvp, Property NN: <title>`.
- When behaviour changes deliberately, update the test to the spec; never weaken an assertion to make it pass.
