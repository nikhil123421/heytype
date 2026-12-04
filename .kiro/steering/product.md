---
inclusion: always
---

# HEYTYPE: product and hard rules

HEYTYPE is a competitive multiplayer horror typing game. Players race the same passage for a timed match (`match_duration_seconds`, currently 90), scored by net WPM, and curse each other with powerups bought with coins (the roster is `POWERS` in `backend/app/config.py`, currently 11). Modes: public 1 v 1 matchmaking, private rooms for 2-4 players, and vs AI (Easy / Medium / Hard bot). Accounts: Google sign-in (saved) or guest (in memory, never saved).

The full behaviour is in the spec at `.kiro/specs/hextype-mvp/` (`requirements.md`, `design.md`, `tasks.md`). Read the relevant requirement before changing behaviour; the files are too large to include in every turn. When a request changes behaviour, amend the spec (new requirement or "superseded by Requirement N") before or together with the code.

## Stack (fixed)

- Backend: Python 3.12, FastAPI + python-socketio, asyncpg. `backend/`
- Frontend: React 19 + TypeScript + Vite + Tailwind v3 + Zustand + socket.io-client + motion. `frontend/`
- Database and Google auth: Supabase (Postgres + Auth). Migrations in `backend/migrations/NNNN_*.sql`.
- Hosting: game server on Render (one instance, one worker), website on Vercel.
- Do not add: a Node backend, Redis, microservices, Docker, or 3D.

## Non-negotiable rules

1. **The server is authoritative.** The client predicts and renders; the server decides every keystroke, effect, reward and balance. Never trust a client-sent outcome.
2. **No fake data.** Screens show real server data or an honest empty state.
3. **Never print secrets.** Don't echo, log or paste `DATABASE_URL`, `TOKEN_HASH_KEY`, session tokens or OAuth secrets. To check an env file, print key names and set/empty only.
4. **Guests are never written to the database.** Guest state lives in `app/services/guest_store.py`.
5. **One game-server process.** Rooms and matches live in memory; never introduce multiple workers or instances.
6. **Applied migrations are immutable.** Never edit an existing file in `backend/migrations/`; add the next number. Back up affected rows before applying to the real database.
8. **Don't hardcode the roster size or match length** in code or tests; read `POWERS` and `GameConfig`. Both have changed during the project.
7. **Never modify the user's `app_config` rows or real players** in tests. Test players use the `e2e_` prefix and are cleaned up.
