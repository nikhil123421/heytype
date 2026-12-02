# Design Document: HEYTYPE (hextype-mvp)

## Overview

HEYTYPE is a server-authoritative, real-time multiplayer typing race with Halloween-themed sabotage powers. The design follows the fixed stack mandated by the requirements: a React/TypeScript/Tailwind frontend using `socket.io-client`, a single-process Python/FastAPI backend using `python-socketio`, and Supabase PostgreSQL for all persistence. There is no Redis, no Node backend, and no microservices — all live game state (Rooms, Matches, Typed_Buffers, Effects, rate-limit buckets) lives in the memory of the one backend process, matching Requirement 33.8 and the "Known MVP Limitations" section.

The design is organized around a hard separation of concerns demanded implicitly by the requirements' emphasis on server authority (Req 33) and explicitly by testability:

- **Pure game-logic modules** (typing engine, power engine, economy engine, matchmaking/state-machine logic) that take immutable inputs and return new state plus outcomes. These contain zero I/O, zero Socket.IO, zero SQL. They are the target of property-based testing.
- **Transport adapters** (Socket.IO event handlers, FastAPI routes) that are thin: parse/validate payload, call a pure function or a repository method, serialize the result, nothing else.
- **Repositories** that are the only code allowed to touch Supabase Postgres, using an async driver with explicit transactions (see Database Design).
- **A per-Room single-threaded event queue** that gives Requirement 9.4 / 33.6's "consistent order" guarantee without needing Redis or a distributed lock.

This document covers architecture, components, data model, correctness properties, error handling, and testing strategy, and additionally the implementation-ready detail requested: full Socket.IO/HTTP contracts, database schema, security model, deployment topology, and a traceability matrix.

## Architecture

### High-Level System Diagram

```mermaid
graph TB
    subgraph Browser["Game_Client (React + TS + Tailwind)"]
        UI[React UI Components]
        SM[Client State Store]
        SIO_C[socket.io-client]
        HTTP_C[fetch/HTTP client]
    end

    subgraph Backend["Game_Server (single FastAPI process)"]
        FASTAPI[FastAPI HTTP Routers]
        SOCKETIO[python-socketio ASGI app]
        QUEUES["Per-Room Event Queues (asyncio)"]
        ENGINES["Pure Engines: Typing / Power / Economy / Match State"]
        REPOS["Repositories (asyncpg)"]
        TIMERS["Background Tasks: race timers, grace timers, cleanup, unpaid reprocessing"]
    end

    subgraph DB["Supabase PostgreSQL"]
        PG[(Postgres: players, rooms snapshot n/a, matches, ledger, inventory, purchases)]
    end

    UI --> SM
    SM --> SIO_C
    SM --> HTTP_C
    SIO_C -- WSS Socket.IO events --> SOCKETIO
    HTTP_C -- HTTPS REST --> FASTAPI
    FASTAPI --> REPOS
    SOCKETIO --> QUEUES
    QUEUES --> ENGINES
    ENGINES --> REPOS
    TIMERS --> QUEUES
    TIMERS --> REPOS
    REPOS -- asyncpg, service-role connection string --> PG
```

**Boundary rules:**
- The Game_Client never computes authoritative Progress, WPM, Accuracy, Finish, or rankings; it only renders server-pushed state and predicts pending keystrokes for responsiveness (Req 33.1, 12.7, 12.8).
- HTTP is used only for stateless, non-real-time operations: registration/auth, static content like the Price_Table, and operational endpoints. Everything inside a Match (keystrokes, power activation, progress, effects, ready-toggles, room membership) is Socket.IO, because it needs low-latency, ordered, bidirectional push (Req 33.5, 33.6).
- Rooms and Matches never touch the database directly during RACING; only terminal events (registration, purchases, match payment) hit Postgres. This keeps the hot path (keystroke processing) in-memory and fast.

### Per-Room Ordered Event Queue

Requirement 9.4 (Finish_Order_Key uses Room_Queue_Sequence) and Requirement 33.6 (consistent event order per Room) require a single, serialized ordering authority per Room. Because the backend is a single asyncio process, this is implemented without Redis:

- Each `Room` object owns an `asyncio.Queue` and a dedicated `asyncio.Task` ("room worker") that `await`s items from the queue in a loop and processes them one at a time to completion before pulling the next item.
- Every Socket.IO event handler for a Room-scoped event (keystroke, activation, ready-toggle, join, leave, resync) does not mutate state directly. It constructs a `RoomEvent` and does `await room.queue.put(event)`, then `await`s a per-event `asyncio.Future` that the room worker resolves with the result (ack or rejection) once processed. This gives the handler a simple request/response shape while guaranteeing global per-Room ordering.
- The `Room_Queue_Sequence` (Req: Finish_Order_Key) is simply a monotonically increasing integer the room worker assigns to each event as it dequeues it (not as it enters the queue), satisfying "Room_Queue_Sequence of that Keystroke" = dequeue order.
- The Game_Server_Clock is `time.monotonic()` for all durations/ordering (Start_Time deltas, Effect start/expiry, Power_Cooldown, Finish_Order_Key elapsed time, token-bucket refill) and `datetime.now(timezone.utc)` only for values that are persisted/displayed as wall-clock (match timestamps in the DB, log timestamps). This matches the Glossary's Game_Server_Clock definition and Req 33.2.
- No cross-Room coordination is ever needed, so each Room's worker is fully independent; different Rooms process concurrently and never block each other.

```mermaid
sequenceDiagram
    participant C as Game_Client
    participant H as Socket.IO Handler (thin adapter)
    participant Q as Room Event Queue
    participant W as Room Worker (asyncio Task)
    participant E as Pure Engines
    participant R as Repository

    C->>H: emit "keystroke" {match_id, event_id, seq, key}
    H->>H: validate payload shape (pydantic)
    H->>Q: put RoomEvent(KEYSTROKE, sid, payload, future)
    Q->>W: dequeue (assigns Room_Queue_Sequence)
    W->>E: process_keystroke(room_state, player_state, event)
    E-->>W: (new_state, outcome | rejection)
    W->>W: mutate in-memory Room/Match/Player state
    W-->>H: resolve future(outcome)
    H-->>C: ack/reject payload
    W->>Q: (if Finish) enqueue broadcast of results
```

### Match and Room Lifecycle (State Machines)

```mermaid
stateDiagram-v2
    [*] --> LOBBY
    LOBBY --> COUNTDOWN: all members ready (2-4 members)
    COUNTDOWN --> LOBBY: cancelled (disconnect/not-ready/leave)
    COUNTDOWN --> RACING: countdown elapses
    RACING --> FINISHED: closure condition met
    FINISHED --> LOBBY: rematch request or 30s timeout
    LOBBY --> [*]: room deleted (idle 10 min or last member left)
```

```mermaid
stateDiagram-v2
    [*] --> COUNTDOWN: Match created with new Match_Id
    COUNTDOWN --> CANCELLED: disconnect/not-ready/leave
    COUNTDOWN --> RACING: countdown elapses
    RACING --> FINISHED: closure condition met
    CANCELLED --> [*]
    FINISHED --> [*]: Match becomes a Closed_Match (immutable)
```

Room_State mirrors Match_State while a Match exists (Glossary). The Room keeps a `current_match: Optional[Match]` pointer and a `closed_match_ids: set[MatchId]` for the lifetime of the Room (in memory only — lost on restart per Req 39, which is acceptable because Closed_Match immutability is about rejecting stale events, not about surviving a restart).

## Components and Interfaces

### Backend Project Structure

```
backend/
  app/
    main.py                     # FastAPI app creation, lifespan, mounts Socket.IO ASGI app
    config.py                   # Pydantic Settings: env-based config, startup validation (Req 27.3, 34.8)
    deps.py                     # FastAPI dependencies: auth, db pool access
    logging_setup.py            # structured logging, secret redaction (Req 34.9)

    api/                        # HTTP routers (thin)
      registration.py           # POST /api/register
      session.py                # GET /api/me (token restore)
      shop.py                   # GET /api/shop, GET /api/inventory
      stats.py                  # GET /api/stats, GET /api/matches
      health.py                 # GET /health, GET /ready

    realtime/                   # Socket.IO layer (thin adapters)
      server.py                 # socketio.AsyncServer instance, ASGI mount
      auth.py                   # handshake auth (Req 35.2)
      handlers_room.py          # create_room, join_room, leave_room, toggle_ready
      handlers_match.py         # keystroke, resync
      handlers_power.py         # activate_power
      handlers_shop.py          # purchase (also exposed via Socket.IO for symmetry; HTTP is canonical)
      handlers_matchmaking.py   # find_match, cancel_match_search (Req 42, amendment)
      broadcast.py              # scoped broadcast helpers (Req 33.4 redaction)

    domain/                     # PURE engines — no I/O, no framework imports
      room.py                   # Room, RoomState, membership, host succession
      match.py                  # Match, MatchState, Current_Match pointer, closed-match tracking
      typing_engine.py          # Typed_Buffer, Correct_Prefix, Progress, WPM, Accuracy, keystroke pipeline S1-S11
      power_engine.py           # Effect model, activation validation order, interaction matrix
      rate_limit.py             # TokenBucket, FixedWindowCounter (Event_Budget, join/resync/purchase/activation limits)
      economy.py                # reward entitlement computation (pure), price table lookups
      ranking.py                # Finish_Order_Key ordering, DNF ranking
      matchmaking.py            # pure MatchmakingQueue (Req 42, amendment)
      ids.py                    # Room_Code generation/alphabet, token generation helpers (pure wrapper over secrets)
      errors.py                 # Rejection_Reason / Activation_Rejection_Reason enums + exceptions

    services/                   # orchestration: engines + repositories, still transport-agnostic
      room_service.py
      match_service.py          # owns the per-Room asyncio.Queue + worker task
      power_service.py
      economy_service.py        # purchase + reward payment orchestration (calls repos' transactional methods)
      matchmaking_service.py    # in-memory FIFO queue orchestration (Req 42, amendment)
      auth_service.py           # token issuance/verification (hash+compare), guest registration
      background_jobs.py        # race timers, grace timers, idle-room cleanup, unpaid reprocessing loop

    repositories/                # ONLY place SQL/asyncpg lives
      db.py                      # asyncpg pool creation, connection/transaction helpers
      players_repo.py
      ledger_repo.py
      inventory_repo.py
      purchases_repo.py
      matches_repo.py
      stats_repo.py

    schemas/                     # pydantic request/response + Socket.IO payload models
      http_schemas.py
      socketio_schemas.py

  migrations/                    # SQL migration files (see Database Design)
  tests/
    unit/                        # pure engine tests incl. Hypothesis property tests
    integration/                 # DB + Socket.IO integration tests
    load/                        # Req 33.5 load test scripts
  pyproject.toml
```

### Frontend Project Structure

```
frontend/
  src/
    main.tsx
    App.tsx                      # top-level router

    pages/
      LandingPage.tsx
      SearchingPage.tsx          # matchmaking search (Req 42), added by the amendment
      MatchFoundPage.tsx         # "FREQUENCY LOCKED" (Req 42), added by the amendment
      ProfilePage.tsx            # PROFILE (Req 31.12), added by the amendment
      UsernameEntryPage.tsx
      CreateJoinRoomPage.tsx
      LobbyPage.tsx
      TypingArenaPage.tsx
      ShopPage.tsx
      StatisticsPage.tsx
      MatchResultsPage.tsx       # may render as an overlay/section of TypingArenaPage

    components/
      typing/
        PassageDisplay.tsx       # correct/mistake/phantom-placeholder rendering, cursor marker
        TypingInput.tsx          # captures keydown, discards paste/composition/auto-repeat (Req 14.1, 14.2)
        OpponentProgressLane.tsx
        EffectOverlay.tsx        # Flip rotation, Fog blur, DT marker, PF placeholder glyphs
        RaceTimer.tsx
      lobby/
        MemberList.tsx
        ReadyToggle.tsx
        RoomCodeDisplay.tsx
      power/
        PowerBar.tsx             # Alt+1..4 shortcuts, charge counts, cooldown state
        TargetSelector.tsx
      shop/
        ShopItem.tsx
      stats/
        MatchHistoryTable.tsx
        StatsSummary.tsx
      shell/                     # added by the amendment: AppShell, NavBar, BalanceBadge
      matchmaking/               # added by the amendment: SearchTimer, OpponentCard
      common/
        ThemedError.tsx
        ReconnectingBanner.tsx
        LoadingSpinner.tsx

    state/
      store.ts                   # Zustand store(s) — see State Management rationale below
      slices/
        sessionSlice.ts          # Player_Token, player id/username, coins, inventory
        roomSlice.ts              # Room_State, members, ready flags, Room_Code
        matchSlice.ts             # Match_State, Passage, Typed_Buffer (own, predicted+authoritative), progress map, effects
        connectionSlice.ts       # socket connection status, clock offset, reconnecting flag

    realtime/
      socket.ts                   # socket.io-client instance, auth payload, reconnection config
      clockSync.ts                 # ping sampling + median-RTT offset calc (Req 7.8) — pure function, fast-check tested
      eventHandlers.ts             # binds server->client events into store updates
      reconciliation.ts            # predicted vs authoritative Typed_Buffer diffing (Req 36.14-36.16) — pure function, fast-check tested
      sequenceTracker.ts            # per-match Event_Id/Sequence_Number bookkeeping, retransmission timer (Req 14.4, 36.15, 36.19)

    api/
      httpClient.ts
      registration.ts
      shop.ts
      stats.ts

    theme/
      tailwind.config.ts           # horror palette, custom font family
      motion.ts                    # reduced-motion-aware animation presets (Req 32.4)

    hooks/
      useClockOffset.ts
      useKeyboardShortcuts.ts       # Alt+1..4
      useReducedMotion.ts

    types/
      domain.ts                     # TypeScript mirrors of backend schemas (Typed_Buffer entry, Effect, etc.)

  tests/
    unit/                           # Vitest + RTL
    property/                       # fast-check properties for reconciliation.ts, clockSync.ts, sequenceTracker.ts
    e2e/                            # optional Playwright
```

### State Management Choice

**Recommendation: Zustand**, with one store split into slices (session, room, match, connection), rather than React Context+reducer or Redux.

Rationale:
- Match state changes at high frequency (progress broadcasts every ≤100ms, per-keystroke acks). Context+reducer re-renders the entire provider subtree on every dispatch unless manually memoized; Zustand's selector-based subscriptions let components like `OpponentProgressLane` re-render only when the specific opponent's progress value changes, which matters for the 4-player race UI.
- No boilerplate reducers/actions files are required for what is fundamentally "apply this authoritative snapshot from the server," which matches the server-push nature of this app (the client is a renderer, Req 33.1) better than Redux's command-oriented model.
- Zustand stores are plain functions, trivially unit-testable without a React tree, which helps when testing `reconciliation.ts`-driven state transitions.
- Redux Toolkit was considered and rejected only for being heavier boilerplate with no corresponding benefit here (no time-travel debugging requirement, no complex middleware need).

### Backend Engine Interfaces (pure, illustrative signatures)

```python
# domain/typing_engine.py

@dataclass(frozen=True)
class TypedEntry:
    kind: Literal["char", "phantom"]
    char: Optional[str]  # None when kind == "phantom"

@dataclass(frozen=True)
class PlayerTypingState:
    typed_buffer: tuple[TypedEntry, ...]
    counted_correct: int
    counted_total: int
    peak_progress: float            # unrounded ratio, 0.0-1.0
    armed_character: Optional[str]
    last_consumed_sequence: int
    seen_event_ids: frozenset[str]
    finished_at: Optional[float]     # monotonic seconds since Start_Time, None if not finished

@dataclass(frozen=True)
class KeystrokeOutcome:
    outcome: Literal["APPLIED", "ARMED", "NO_OP"]
    new_state: PlayerTypingState

@dataclass(frozen=True)
class KeystrokeRejection:
    reason: RejectionReason   # enum: NOT_MEMBER, WRONG_MATCH, MATCH_CLOSED, NOT_RACING, ...
    include_buffer: bool       # true for DUPLICATE_EVENT, STALE_SEQUENCE, SEQUENCE_GAP, INVALID_KEY, RATE_LIMITED

def process_keystroke(
    passage: str,
    state: PlayerTypingState,
    active_effects: ActiveEffectsView,   # independent booleans: double_tap_active, phantom_fingers_active
    event: KeystrokeEvent,                # match_id, event_id, sequence_number, key ("BACKSPACE" or 1 ASCII char)
    match_status: MatchStatusView,        # is_current_match, is_closed_match, match_state, player_finished, player_dnf
    now_monotonic: float,
) -> tuple[KeystrokeOutcome | KeystrokeRejection, PlayerTypingState]:
    """Implements pipeline steps S1-S11 exactly (see Typing Engine section). Pure: no I/O."""

def correct_prefix_length(buffer: tuple[TypedEntry, ...], passage: str) -> int: ...
def progress_ratio(correct_prefix_len: int, passage_len: int) -> float: ...
def wpm(correct_prefix_len: int, elapsed_seconds: float) -> float: ...
def accuracy_ratio(counted_correct: int, counted_total: int) -> float: ...
def is_finished(buffer: tuple[TypedEntry, ...], passage: str) -> bool: ...
```

```python
# domain/power_engine.py

@dataclass(frozen=True)
class Effect:
    power: Power
    caster_id: PlayerId
    target_id: PlayerId
    start: float   # monotonic
    expiry: float  # monotonic

def effect_active(effect: Effect, now_monotonic: float) -> bool:
    """start <= now < expiry. Pure function of three floats — Req 17/22 clock-purity."""
    return effect.start <= now_monotonic < effect.expiry

def validate_activation(
    request: ActivationRequest,
    caster_room_membership: bool,
    match_view: MatchStatusView,
    seen_request_ids: frozenset[str],
    rate_limiter_ok: bool,
    caster_status: CasterStatusView,     # finished, dnf
    target_view: TargetView,              # exists_in_room, is_self, finished, dnf, disconnected
    cooldown_ready: bool,
    charge_count: int,
    target_already_has_effect: bool,
) -> ActivationRejectionReason | None:
    """Implements the exact (a)-(k) precedence order of Requirement 15.2. Returns None on success."""

def apply_double_tap_only(state: PlayerTypingState, passage: str, key: str) -> ...: ...
def apply_phantom_fingers_only(state: PlayerTypingState, key: str) -> ...: ...
def apply_double_tap_plus_phantom(state: PlayerTypingState, key: str) -> ...: ...
```

```python
# domain/economy.py

@dataclass(frozen=True)
class RewardEntitlement:
    player_id: PlayerId
    reward_type: Literal["participation", "win", "accuracy_bonus"]
    requested_amount: int

def compute_entitlements(
    match_result: MatchResultView,   # per-player: peak_progress, finished, accuracy, present_at_start
    winner_id: Optional[PlayerId],
    reward_table: RewardTable,
) -> list[RewardEntitlement]:
    """Pure function: Req 25. Returns [] entirely if no player finished (Req 25.5)."""

def apply_reward_cap(
    requested: int,
    already_granted_in_window: int,
    cap: int,
) -> tuple[int, bool]:
    """Returns (granted_amount, capped_flag). granted = min(requested, max(0, cap - already_granted))."""
```

```python
# domain/rate_limit.py

@dataclass(frozen=True)
class TokenBucketState:
    tokens: float
    last_refill: float  # monotonic

def refill(state: TokenBucketState, now: float, rate_per_sec: float, capacity: float) -> TokenBucketState: ...
def try_consume(state: TokenBucketState, now: float, rate_per_sec: float, capacity: float) -> tuple[bool, TokenBucketState]: ...

@dataclass(frozen=True)
class FixedWindowCounterState:
    window_start: float
    count: int

def try_increment(state: FixedWindowCounterState, now: float, window_seconds: float, limit: int) -> tuple[bool, FixedWindowCounterState]: ...
```

### Socket.IO Handler Shape (thin adapter, illustrative)

```python
# realtime/handlers_match.py

@sio.event
async def keystroke(sid, data):
    payload = KeystrokePayload.model_validate(data)   # pydantic: shape/type validation only
    room = await room_registry.get_room_for_sid(sid)
    if room is None:
        return {"ok": False, "reason": "NOT_MEMBER"}
    future = asyncio.get_event_loop().create_future()
    await room.queue.put(RoomEvent(kind="KEYSTROKE", sid=sid, payload=payload, future=future))
    return await future   # resolved by the room worker with ack/rejection dict
```

The handler never touches `Typed_Buffer`, never computes Progress, and never writes to Postgres directly — it only routes.

## Data Models

### Backend In-Memory Domain Objects (not persisted as-is)

```python
@dataclass
class Room:
    room_code: str
    host_id: PlayerId
    members: dict[PlayerId, Member]           # join order preserved (dict insertion order)
    state: RoomState                           # LOBBY | COUNTDOWN | RACING | FINISHED
    current_match: Optional[Match]
    closed_match_ids: set[MatchId]
    last_passage_id: Optional[str]
    created_at: float
    last_active_at: float
    queue: asyncio.Queue
    worker_task: asyncio.Task
    next_room_queue_sequence: int = 0

@dataclass
class Member:
    player_id: PlayerId
    username: str
    sid: Optional[str]                         # None while disconnected within grace period
    ready: bool
    joined_at: float
    disconnect_grace_deadline: Optional[float]

@dataclass
class Match:
    match_id: MatchId
    room_code: str
    passage_id: str
    passage_text: str
    state: MatchState                          # COUNTDOWN | RACING | FINISHED | CANCELLED
    start_time: Optional[float]                # monotonic; set on RACING
    countdown_deadline: Optional[float]
    post_finish_deadline: Optional[float]
    max_duration_deadline: Optional[float]
    players: dict[PlayerId, MatchPlayerState]
    winner_id: Optional[PlayerId]
    finish_events: list[FinishRecord]          # ordered by Finish_Order_Key as recorded
    payment_status: Literal["UNPAID", "PAID"]  # mirrors DB row once persisted

@dataclass
class MatchPlayerState:
    typing: PlayerTypingState
    active_effects: list[Effect]
    rate_bucket: TokenBucketState
    status: Literal["ACTIVE", "FINISHED", "DNF"]
    present_at_start: bool
    last_power_activation_at: Optional[float]
    seen_activation_request_ids: dict[str, ActivationOutcome]
```

### PostgreSQL Schema (Supabase)

All tables live in the `public` schema. RLS is enabled on every table with **no** policies for `anon` or `authenticated` roles (Req 34.3, 34.4) — only the backend's service-role/direct-Postgres connection bypasses RLS, so no browser client can read or write any table even if it obtained a Supabase anon key.

```sql
-- players: one row per registered guest identity (Req 1, 2)
CREATE TABLE players (
    player_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username        TEXT NOT NULL,
    username_lower  TEXT NOT NULL,              -- generated/maintained for case-insensitive uniqueness
    token_hash      TEXT NOT NULL,               -- SHA-256 (or HMAC) hex digest, never the raw token
    coin_balance    BIGINT NOT NULL DEFAULT 0 CHECK (coin_balance >= 0),  -- Req 2.4
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT players_username_format CHECK (username ~ '^[A-Za-z0-9_]{3,16}$'),
    CONSTRAINT players_username_lower_unique UNIQUE (username_lower),
    CONSTRAINT players_token_hash_unique UNIQUE (token_hash)
);

-- inventory: one row per (player, power) (Req 15, 29)
-- Superseded by Requirement 45 / migration 0007: the CHECK below is replaced with the
-- ten-Power roster. Shown here as originally written; see "Power Roster and Original
-- Visual Language (Amendment, Requirements 45-46)" for the 0007 migration.
CREATE TABLE inventory (
    player_id   UUID NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
    power       TEXT NOT NULL CHECK (power IN ('FLIP_CURSE','DOUBLE_TAP_CURSE','FOG_OF_FEAR','PHANTOM_FINGERS')),
    charges     INTEGER NOT NULL DEFAULT 0 CHECK (charges >= 0 AND charges <= 99),  -- Req 2.4, 28.6
    PRIMARY KEY (player_id, power)
);

-- transaction_ledger: append-only audit trail; balance MUST equal sum of entries (Req 2.5, 25.9, 28.2)
CREATE TABLE transaction_ledger (
    entry_id         BIGSERIAL PRIMARY KEY,
    player_id        UUID NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
    reference_key    TEXT NOT NULL UNIQUE,         -- starting_balance:<player_id> | reward:<match_id>:<player_id>:<type> | purchase:<player_id>:<purchase_id>
    entry_type       TEXT NOT NULL CHECK (entry_type IN ('starting_balance','reward','purchase')),
    direction        TEXT NOT NULL CHECK (direction IN ('credit','debit')),
    requested_amount INTEGER NOT NULL CHECK (requested_amount >= 0),
    granted_amount   INTEGER NOT NULL CHECK (granted_amount >= 0),
    capped           BOOLEAN NOT NULL DEFAULT false,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_ledger_player_created ON transaction_ledger (player_id, created_at);

-- purchases: idempotency record for shop buys (Req 28)
-- Superseded by Requirement 45 / migration 0007: the CHECK below admits the ten-Power
-- roster plus the two legacy values FLIP_CURSE and FOG_OF_FEAR so purchase history stays valid.
CREATE TABLE purchases (
    player_id    UUID NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
    purchase_id  TEXT NOT NULL CHECK (purchase_id ~ '^[A-Za-z0-9_-]{16,64}$'),
    power        TEXT NOT NULL CHECK (power IN ('FLIP_CURSE','DOUBLE_TAP_CURSE','FOG_OF_FEAR','PHANTOM_FINGERS')),
    quantity     INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10),
    total_cost   INTEGER NOT NULL CHECK (total_cost >= 0),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (player_id, purchase_id)             -- Req 28: unique per player
);

-- matches: one row per closed Match (rows are written at closure, not during RACING) (Req 26)
CREATE TABLE matches (
    match_id        UUID PRIMARY KEY,
    room_code       TEXT NOT NULL,
    passage_id      TEXT NOT NULL,
    winner_id       UUID REFERENCES players(player_id),
    started_at      TIMESTAMPTZ NOT NULL,
    closed_at       TIMESTAMPTZ NOT NULL,
    payment_status  TEXT NOT NULL CHECK (payment_status IN ('UNPAID','PAID')) DEFAULT 'UNPAID',
    payment_attempts INTEGER NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_matches_unpaid ON matches (payment_status) WHERE payment_status = 'UNPAID';

-- match_players: one row per player per match; the durable record of Requirement 30 statistics (Req 9, 30)
CREATE TABLE match_players (
    match_id        UUID NOT NULL REFERENCES matches(match_id) ON DELETE CASCADE,
    player_id       UUID NOT NULL REFERENCES players(player_id),
    rank            INTEGER NOT NULL,              -- 1 = first, ties never occur (Req 9.4)
    result          TEXT NOT NULL CHECK (result IN ('FINISHED','DNF')),
    wpm             NUMERIC(6,1),
    accuracy        NUMERIC(5,1),
    peak_progress   NUMERIC(5,2) NOT NULL,          -- unrounded-ish ratio *100, stored to 2dp for audit
    elapsed_typing_seconds NUMERIC(8,3),             -- Start_Time to last accepted keystroke, for Req 30.5
    coins_granted   INTEGER NOT NULL DEFAULT 0,
    is_winner       BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY (match_id, player_id)
);
CREATE INDEX idx_match_players_player ON match_players (player_id, match_id);

-- passages: seeded Passage_Library (Req 8)
CREATE TABLE passages (
    passage_id   TEXT PRIMARY KEY,
    text         TEXT NOT NULL CHECK (char_length(text) BETWEEN 150 AND 300)
);

-- app_config: runtime-tunable Price_Table / Reward_Table values (Req 27), loaded at startup into memory
CREATE TABLE app_config (
    key          TEXT PRIMARY KEY,
    value        JSONB NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Row Level Security: enabled everywhere, no policies for anon/authenticated (Req 34.3, 34.4)
ALTER TABLE players ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE transaction_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE match_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_config ENABLE ROW LEVEL SECURITY;
-- Intentionally: no CREATE POLICY statements for anon/authenticated. Only the service-role
-- connection (which bypasses RLS by Postgres/Supabase convention) may read/write.
```

**Why no `rooms` table:** Rooms and in-flight Matches are explicitly ephemeral, in-memory-only state per Req 33.8 and Req 39.1 ("Rooms and Matches are held in memory and are lost when the process stops"). Persisting them would contradict the documented restart semantics (Req 39) and add write load to the hot path for no required benefit. Only the **result** of a closed Match is durable.

**Reward cap query:** computed as `SELECT COALESCE(SUM(granted_amount), 0) FROM transaction_ledger WHERE player_id = $1 AND entry_type = 'reward' AND created_at > now() - interval '60 minutes' FOR UPDATE` is not valid SQL on an aggregate, so in practice the cap check locks the `players` row (`SELECT ... FOR UPDATE` on `players`) first — see Reward Processing Transaction below — and then runs the plain `SUM(...)` read within that same transaction, which is sufficient because the player row lock serializes all concurrent reward-crediting transactions for that player.

### Entity-Relationship Diagram

```mermaid
erDiagram
    PLAYERS ||--o{ INVENTORY : owns
    PLAYERS ||--o{ TRANSACTION_LEDGER : has
    PLAYERS ||--o{ PURCHASES : makes
    PLAYERS ||--o{ MATCH_PLAYERS : participates
    MATCHES ||--o{ MATCH_PLAYERS : contains
    MATCHES }o--|| PASSAGES : uses
    PLAYERS {
        uuid player_id PK
        text username
        text token_hash
        bigint coin_balance
    }
    INVENTORY {
        uuid player_id FK
        text power
        int charges
    }
    TRANSACTION_LEDGER {
        bigserial entry_id PK
        uuid player_id FK
        text reference_key
        text entry_type
        int granted_amount
        bool capped
    }
    PURCHASES {
        uuid player_id FK
        text purchase_id
        text power
        int quantity
    }
    MATCHES {
        uuid match_id PK
        text room_code
        text passage_id FK
        uuid winner_id FK
        text payment_status
    }
    MATCH_PLAYERS {
        uuid match_id FK
        uuid player_id FK
        int rank
        text result
        int coins_granted
    }
    PASSAGES {
        text passage_id PK
        text text
    }
```

### Database Access Pattern

**Decision: asyncpg with explicit transactions / SQL functions, not the Supabase REST (PostgREST) client.**

Rationale (Req 34.1, 34.6): purchases and reward payment both require multi-statement atomicity (check balance → debit → credit inventory → insert ledger row, all-or-nothing, under a row lock) plus `SELECT ... FOR UPDATE`. The Supabase REST client (PostgREST) executes one statement per call with no shared transaction across calls, so it cannot express "lock this row, read it, conditionally write three tables, commit." The backend therefore connects directly to the Supabase Postgres instance (the same database Supabase REST would use) with `asyncpg`, using the **service-role/direct Postgres connection string** held only in backend environment configuration (Req 34.1). All multi-step business transactions are plain `asyncpg` transactions (`async with conn.transaction():`) wrapping explicit `SELECT ... FOR UPDATE` + `INSERT`/`UPDATE` statements; the design does not require Postgres stored procedures, but equivalent SQL functions are an acceptable alternative if preferred during implementation.

`asyncpg` vs `psycopg` (async) is listed under Open Technical Decisions below — `asyncpg` is used as the running default because of its maturity and performance under `asyncio`, but either is compatible with this design.

### Migration Approach

Plain, ordered SQL files in `backend/migrations/0001_init.sql`, `0002_...sql`, applied with a minimal runner (e.g. `yoyo-migrations` or a short custom script using `asyncpg` that tracks applied filenames in a `schema_migrations` table). No ORM migration framework (Alembic) is required since there is no ORM — keeps the stack minimal per the "no unnecessary infrastructure" constraint. `app_config` seed rows (Price_Table, Reward_Table defaults) and the `passages` seed data (≥20 rows, Req 8.1) are inserted by a seed migration file, not hand-entered at runtime.

### Config Loading

`app/config.py` defines a `Settings` (pydantic `BaseSettings`) object populated from environment variables for secrets and topology (`DATABASE_URL`, `CORS_ORIGINS`, `TRUSTED_FORWARDED_HEADER`), and a `GameConfig` object loaded at startup from the `app_config` table (Price_Table, Reward_Table, Power durations, Power_Cooldown, Disconnect_Grace_Period, Max_Race_Duration, Post_Finish_Window, token-bucket rate/capacity, Event_Budget, join/resync/purchase/activation limits, Inventory cap, purchase quantity cap, unpaid reprocessing interval, Fog blur radius). Both are validated eagerly during FastAPI's `lifespan` startup; any non-positive-integer/out-of-range value aborts startup and logs the offending key name, satisfying Req 27.3 and Req 34.8. Splitting "secrets/topology" (env) from "game balance" (DB table) lets the Price_Table/Reward_Table be tuned via a simple admin SQL update without a redeploy, while secrets never enter the database.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Registration creates a reconcilable starting balance

For any valid, unused Username, registering a new Player atomically creates exactly one Player row whose `coin_balance` equals the Reward_Table starting balance and exactly one `transaction_ledger` row with reference key `starting_balance:<player_id>` whose `granted_amount` equals that same balance.

**Validates: Requirements 1.1, 2.5**

### Property 2: Invalid usernames are always rejected

For any string that is shorter than 3 characters, longer than 16 characters, or contains a character outside `[A-Za-z0-9_]`, registration is rejected and no Player row is created.

**Validates: Requirements 1.2**

### Property 3: Username uniqueness is case-insensitive unless proven by token

For any two registration attempts whose usernames are equal ignoring letter case, the second attempt is rejected with "username taken" unless it carries the Player_Token already issued for that username.

**Validates: Requirements 1.3**

### Property 4: Token-based identity round-trip

For any registered Player, presenting that Player's valid Player_Token restores the same `player_id`, `coin_balance`, and Inventory that existed at the time of the most recent successful write, and presenting any token whose hash matches no stored `token_hash` is always rejected.

**Validates: Requirements 1.4, 1.5**

### Property 5: Room codes are well-formed and unique among active rooms

For any sequence of room-creation requests, every returned Room_Code is exactly 6 characters drawn only from the alphabet excluding `0, O, 1, I, L`, and no two simultaneously active Rooms share a Room_Code.

**Validates: Requirements 3.1**

### Property 6: A Player may belong to at most one Room

For any Player who is currently a member of a Room, a request by that Player to create or join a different Room is always rejected with an error identifying the Player's current Room_Code, and the Player's membership is unchanged.

**Validates: Requirements 3.2, 3.3, 4.6**

### Property 7: Join acceptance is exactly gated by room state and capacity

For any Room with member count `n` and state `s`, a join request succeeds if and only if `s == LOBBY` and `n < 4`; otherwise it is rejected with "room full" (when `n == 4`) or "match in progress" (when `s != LOBBY`), and Room_Code matching is case-insensitive while a malformed or unknown code is always rejected with "room not found".

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5**

### Property 8: Ready-flag mutation is scoped to the acting player only

For any Room with an arbitrary assignment of Ready flags, toggling one Player's Ready flag, or that Player joining or leaving while the Room is in LOBBY, changes only that Player's Ready flag and leaves every other member's Ready flag unchanged; and a Countdown is never started while fewer than 2 members are present regardless of Ready flags.

**Validates: Requirements 5.2, 5.3, 5.4**

### Property 9: Lobby rejects activation and accepts shop operations

For any Room in LOBBY state, every Power activation request is rejected with NOT_RACING, while purchase and Inventory-view requests from members are accepted (subject to their own validation).

**Validates: Requirements 5.5, 16.8**

### Property 10: Host succession selects the earliest remaining joiner

For any Room membership list with distinct join timestamps, when the current Host leaves or is removed, the new Host is always the remaining member with the earliest `joined_at`; when the departing member was the only member, the Room is deleted instead.

**Validates: Requirements 6.2, 6.3**

### Property 11: Leaving during RACING marks DNF without halting the match

For any RACING Match, a Player who requests to leave is marked DNF, that Player's recorded Progress is preserved, and every other Active_Player's typing state is left byte-for-byte unchanged by the departure.

**Validates: Requirements 6.4**

### Property 12: Countdown start is gated purely by membership and readiness

For any Room with between 2 and 4 members, a Countdown (and a new Match in COUNTDOWN with a fresh Match_Id) begins if and only if every member's Ready flag is true; the moment RACING begins, every Player's last Consumed_Sequence_Number is reset to 0 and every Player's token bucket is refilled to capacity.

**Validates: Requirements 7.1, 7.3**

### Property 13: Countdown cancellation is immediate and total

For any Room in COUNTDOWN, a member becoming not-Ready, leaving, or disconnecting always cancels the Countdown immediately, sets the Match_State to CANCELLED, returns the Room to LOBBY, sets exactly that member's Ready flag to not-Ready, and leaves every other member's Ready flag unchanged.

**Validates: Requirements 7.5, 23.8, 24.3**

### Property 14: State transitions are restricted to the legal transition sets

For any attempted Match_State or Room_State transition, the transition is applied if and only if it appears in the Glossary's legal-transition list for that state machine (`COUNTDOWN→CANCELLED`, `COUNTDOWN→RACING`, `RACING→FINISHED` for Match_State; the five listed Room_State edges); every other requested transition is rejected and leaves the current state unchanged.

**Validates: Requirements 7.7**

### Property 15: Clock-offset estimation uses the median-RTT sample

For any set of at least 5 ping round-trip samples, the computed clock offset always equals the offset value associated with the sample whose round-trip time is the median of the set.

**Validates: Requirements 7.8**

### Property 16: Passage selection never immediately repeats

For any Room with a recorded previous Passage_Id and a Passage_Library containing more than one Passage, the Passage selected for a new Countdown is never equal to the Room's previous Passage_Id.

**Validates: Requirements 8.2**

### Property 17: Typed_Buffer never exceeds the Passage length and append rules are exact

For any Passage and any sequence of accepted printable-character Keystrokes with no active input-affecting Power, each Keystroke that reaches step S10 while the Typed_Buffer is shorter than the Passage either appends the submitted character (correct or Mistake, matching the Passage comparison with case/space/punctuation significance) and is a correct or incorrect Counted_Keystroke respectively, or — when the Typed_Buffer is already at Passage length — is acknowledged NO_OP, leaves the Typed_Buffer unchanged, is not a Counted_Keystroke, arms no character, and appends no Phantom_Placeholder; the Typed_Buffer length never exceeds the Passage length.

**Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.7**

### Property 18: Backspace is a single-entry, Correct-Prefix-consistent removal

For any non-empty Typed_Buffer, a Backspace Keystroke always removes exactly the last entry, decreases the Correct_Prefix length by exactly one if and only if the removed entry was inside the Correct_Prefix, never changes the Counted_Keystroke tally, and always clears any pending Armed_Character; for an empty Typed_Buffer, a Backspace Keystroke leaves the buffer unchanged, clears any Armed_Character, and is acknowledged NO_OP.

**Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5, 11.8**

### Property 19: Accuracy and WPM are computed only from Counted_Keystrokes and the Correct_Prefix

For any sequence of processed Keystrokes, Accuracy always equals correct Counted_Keystrokes divided by total Counted_Keystrokes (or 100 when total is zero), strictly excluding Backspaces, Arming_Presses, Phantom_Placeholder-appending Keystrokes, buffer-full NO_OPs, and every rejected Keystroke; WPM is always computed only from the Correct_Prefix length and is reported as 0 before 1 second has elapsed since Start_Time; both freeze at their Finish-time value once a Player Finishes.

**Validates: Requirements 12.1, 12.4, 12.5, 12.6, 12.9, 12.10, 21.3, 36.13, 37.6**

### Property 20: Server ignores client-asserted outcome fields

For any Game_Client event payload that additionally carries a Progress, WPM, Accuracy, Finish, or timestamp field, the Game_Server's computed outcome is identical to the outcome computed from an otherwise-identical payload with those fields absent.

**Validates: Requirements 12.7, 12.8, 33.1**

### Property 21: Finish is exactly buffer-equals-passage

For any Typed_Buffer and Passage, the Player is recorded as Finished if and only if the Typed_Buffer is exactly equal to the Passage (same length, same characters at every position, containing no Mistake and no Phantom_Placeholder); every Keystroke submitted by that Player afterward is rejected with PLAYER_FINISHED.

**Validates: Requirements 13.1, 13.2, 13.3**

### Property 22: Rejection precedence and no-mutation on early-step failure

For any Keystroke evaluated against the pipeline of Requirement 36.1, exactly one rejection reason is returned when a check fails, chosen by the fixed precedence order of Requirement 36.2 for S2 failures (WRONG_MATCH, then MATCH_CLOSED, then NOT_RACING, then PLAYER_FINISHED, then PLAYER_DNF) and by step order otherwise (S1 NOT_MEMBER before S2 before S3 DUPLICATE_EVENT/STALE_SEQUENCE before S4 INVALID_KEY before S5 RATE_LIMITED); any rejection at steps S1-S5 leaves the Typed_Buffer, Counted_Keystroke tally, Armed_Character, and all Effects byte-for-byte unchanged.

**Validates: Requirements 9.13, 9.14, 10.8, 10.9, 14.5, 14.6, 14.7, 14.8, 36.2, 36.9**

### Property 23: Sequence numbers are consumed exactly when a Keystroke passes S3

For any Keystroke, its Sequence_Number is recorded as consumed if and only if the Keystroke passes step S3 (regardless of its later outcome, including INVALID_KEY and RATE_LIMITED), and is never consumed for a rejection at S1, S2, or S3 itself; a repeated Event_Id is always rejected as DUPLICATE_EVENT and echoes the original recorded outcome; a new Event_Id with Sequence_Number ≤ the last consumed value is always rejected as STALE_SEQUENCE; a Sequence_Number strictly greater than last-consumed+1 is always rejected as SEQUENCE_GAP without being consumed.

**Validates: Requirements 36.3, 36.4, 36.5, 36.6, 36.7, 36.8, 36.18, 37.7, 40.2**

### Property 24: Double Tap (alone) pairing is deterministic and never mis-appends

For any sequence of printable-character Keystrokes while a DOUBLE_TAP_CURSE Effect is active and no PHANTOM_FINGERS Effect is active: a first press of the character expected at the current cursor position arms that character without altering the Typed_Buffer; a second distinct press equal to the Armed_Character appends that character under normal rules and counts one correct Counted_Keystroke; any press differing from the Armed_Character (including the initial press of an unexpected character) clears the Armed_Character, counts exactly one incorrect Counted_Keystroke, and never appends anything to the Typed_Buffer; and a rejected Keystroke (duplicate, stale, gap, or rate-limited) never changes the Armed_Character.

**Validates: Requirements 19.1, 19.2, 19.3, 19.4, 19.5, 19.9, 19.10, 19.11**

### Property 25: Phantom Fingers (alone) always substitutes a placeholder and never aids progress

For any printable-character Keystroke accepted while a PHANTOM_FINGERS Effect is active and no DOUBLE_TAP_CURSE Effect is active, with the Typed_Buffer shorter than the Passage: exactly one Phantom_Placeholder is appended (the pressed character is neither stored nor compared), the placeholder is always a Mistake that ends the Correct_Prefix and is never a Counted_Keystroke, and a Finish is never recorded while any Phantom_Placeholder remains in the Typed_Buffer; a placeholder appended after a pre-existing Mistake leaves that Mistake untouched; after the Effect expires, every existing placeholder remains until removed by Backspace.

**Validates: Requirements 21.1, 21.2, 21.3, 21.4, 21.6, 21.9**

### Property 26: Double Tap + Phantom Fingers combined pairing never reveals or counts a key

For any sequence of printable-character Keystrokes while both a DOUBLE_TAP_CURSE and a PHANTOM_FINGERS Effect are active on the same Player: any character arms when no Armed_Character is pending (any printable character, not only the expected one); a differing character while one is pending replaces the Armed_Character; a press equal to the pending Armed_Character appends exactly one Phantom_Placeholder (never the pressed character) and clears the Armed_Character; no Keystroke in this state is ever a Counted_Keystroke; and when PHANTOM_FINGERS starts while an Armed_Character is already pending from DOUBLE_TAP_CURSE, that Armed_Character is preserved, while when DOUBLE_TAP_CURSE starts while PHANTOM_FINGERS is already active, it starts with no Armed_Character; when PHANTOM_FINGERS expires while DOUBLE_TAP_CURSE remains active, any pending Armed_Character is cleared without being appended.

**Validates: Requirements 22.6, 22.7, 22.8, 22.9, 22.12, 22.13, 22.14, 21.10**

### Property 27: Flip Curse and Fog of Fear are input-neutral

For any sequence of Keystrokes, the resulting Typed_Buffer, Counted_Keystroke tally, and acknowledgement outcomes are identical whether or not a FLIP_CURSE or FOG_OF_FEAR Effect is active on the Player, holding all other Effects and inputs fixed.

**Validates: Requirements 18.2, 20.2, 22.5**

### Property 28: Effect activity is a pure, independent function of the monotonic clock

For any Effect with a recorded start and expiry timestamp, the Effect is treated as active for a given Keystroke if and only if `start <= t < expiry`, where `t` is the Game_Server_Clock value at the moment the Keystroke is dequeued (not when it was sent); this evaluation is independent per Effect (the activity of one Effect never depends on another Effect on the same Target, on the Target's or Caster's connection state, or on the Caster having finished, gone DNF, or disconnected), and once an Effect's expiry has passed, Keystrokes dequeued afterward are always processed as if that Effect were absent even if they were sent before expiry.

**Validates: Requirements 17.2, 17.4, 17.6, 17.8, 17.10, 17.11, 22.2, 22.3, 22.15, 22.16**

### Property 29: Activation validation follows the exact (a)-(k) precedence and is side-effect-free on failure

For any Power activation request evaluated against an arbitrary combination of channel-membership, Match_Id validity, Activation_Request_Id novelty, rate-limit state, Power validity, Match_State, Caster status, Target validity, cooldown state, charge count, and existing-Effect state, exactly one Activation_Rejection_Reason is returned, equal to the first check that fails when evaluated in the order (a) NOT_MEMBER, (b) WRONG_MATCH/MATCH_CLOSED, (c) DUPLICATE_REQUEST, (d) RATE_LIMITED, (e) INVALID_POWER, (f) NOT_RACING, (g) CASTER_FINISHED/CASTER_DNF, (h) INVALID_TARGET/TARGET_UNAVAILABLE, (i) COOLDOWN, (j) NO_CHARGE, (k) ALREADY_ACTIVE; on any failure, the Inventory is unchanged and no Effect is created; on full success, exactly one Power_Charge is deducted and exactly one Effect is created.

**Validates: Requirements 15.2, 15.3, 16.1, 16.2, 16.3, 16.6, 16.7, 16.8, 16.9, 16.11, 17.3**

### Property 30: Caster identity is always taken from the authenticated channel

For any activation request whose payload carries a Caster identifier different from the Realtime_Channel's bound Player, the request is processed as if it had been submitted by the bound Player and the payload's Caster field has no effect on the outcome.

**Validates: Requirements 16.10**

### Property 31: Power_Cooldown is enforced per Caster across all Powers and only successful activations start it

For any Caster, two successful activations are always separated by at least the configured Power_Cooldown measured from the Game_Server_Clock time of the Caster's prior successful activation, regardless of which Powers are involved, and a rejected activation attempt never changes the Caster's cooldown timer.

**Validates: Requirements 15.6**

### Property 32: Activation_Request_Id replay is idempotent

For any Caster and Match, re-submitting an Activation_Request_Id that was already recorded for that Caster in that Match always returns the originally recorded outcome, deducts no additional Power_Charge, and creates no additional Effect, regardless of how many times it is retransmitted.

**Validates: Requirements 15.10, 15.11, 29.1, 29.2**

### Property 33: Purchase validity is exactly gated by balance, catalog membership, quantity, and inventory cap

For any Player with a given balance and Inventory count, and any requested Power/quantity pair, a purchase succeeds if and only if the Power is in the Price_Table, the quantity is an integer from 1 to 10, the balance is at least `price * quantity`, and the resulting Inventory count would not exceed 99; on any failure the balance and Inventory are left unchanged; purchases submitted while the Player is in COUNTDOWN or RACING are always rejected.

**Validates: Requirements 28.2, 28.4, 28.5, 28.6, 28.12**

### Property 34: Purchase_Id replay is idempotent and conflicting reuse is rejected without charge

For any Player and Purchase_Id, re-submitting the same Purchase_Id with the same Power and quantity always returns the original outcome without charging the Player again; re-submitting the same Purchase_Id with a different Power or quantity is always rejected with a conflict error and never changes the balance or Inventory; a Purchase_Id is only ever consumed by a successful purchase, so a rejected purchase's Purchase_Id remains reusable.

**Validates: Requirements 28.7, 28.8, 28.9**

### Property 35: Coin balance never goes negative under concurrent purchases

For any Player balance and any set of concurrently submitted purchase requests whose total cost exceeds the balance, the set of purchases that are accepted (in row-lock acquisition order) never drives the balance below zero, and every request beyond the point of exhaustion is rejected.

**Validates: Requirements 2.4, 28.10**

### Property 36: Ledger reconciliation always holds

For any Player and any sequence of credits (starting balance, rewards) and debits (purchases) recorded in the Transaction_Ledger, the Player's `coin_balance` always equals the sum of granted credit amounts minus the sum of debit amounts recorded for that Player.

**Validates: Requirements 2.5**

### Property 37: Reward entitlement computation matches the finisher/winner/accuracy rules exactly

For any closed Match's per-Player results (Peak_Progress, Finished/DNF status, Accuracy, presence at Start_Time) and winner declaration: if no Player finished, the entitlement set is empty for every Player; otherwise, a participation entitlement exists for exactly the Players present at Start_Time with Peak_Progress ≥ the participation threshold (every Finished Player qualifies, since Peak_Progress is 100%); a win entitlement exists only for a declared Winner; an accuracy-bonus entitlement exists only for a Finished Player in a Match with a declared Winner whose unrounded Accuracy ≥ the accuracy threshold; and a lone remaining Finisher with no other Active_Player at the moment of Finish never receives a win or accuracy-bonus entitlement.

**Validates: Requirements 9.2, 9.3, 9.8, 9.9, 25.1, 25.2, 25.3, 25.4, 25.5, 25.6, 25.7, 30.7**

### Property 38: Reward payment is idempotent, capped, and ordered

For any Match whose Payment_Status is PAID, re-requesting reward processing changes no balance and returns the previously recorded rewards; for any Match being paid for the first time, each Player's reward types are credited in the fixed order participation, win, accuracy bonus, each credited amount equals the lesser of the requested amount and the remaining Reward_Cap computed under that Player's row lock from the sum of granted rewards in the trailing 60-minute window (including rewards from other, concurrently-settling Matches), any shortfall sets the entry's `capped` flag while still recording the entry as processed, and a capped entry is never topped up by a later reprocessing pass.

**Validates: Requirements 26.3, 26.6, 26.7, 26.8, 26.9, 25.9, 25.10, 39.4, 39.5, 39.6**

### Property 39: Finish ordering is a strict total order

For any set of Finish events within one Match, ordering by ascending Finish_Order_Key (elapsed monotonic time since Start_Time first, Room_Queue_Sequence second) always produces a strict total order with no two Finished Players sharing a rank, and DNF Players are ranked after all Finished Players, ordered by Progress-at-closure descending and ties broken by earlier Room join time.

**Validates: Requirements 9.4, 9.10**

### Property 40: Token bucket accepts exactly up to capacity and refills correctly

For any sequence of Keystroke arrival times at a given rate, a per-Player-per-Match token bucket that starts full at Start_Time, refills at the configured rate up to the configured capacity, and persists unchanged across reconnections, accepts an arriving Keystroke if and only if at least one token is available at that instant, and a burst of exactly `capacity` arrivals within a negligible interval is fully accepted with the next arrival rejected as RATE_LIMITED.

**Validates: Requirements 37.1, 37.2, 37.3, 37.4, 37.5, 24.6**

### Property 41: Fixed-window counters enforce every per-identity operation limit

For any operation class governed by a fixed-window limit (registration attempts and invalid-token attempts per Network_Address, join attempts per Player and per Network_Address, resync requests per Player, purchase requests per Player, activation requests per Player, Realtime_Channel Event_Budget per connection, operational-endpoint requests per Network_Address), a request is accepted if and only if fewer than the configured limit have been accepted for that identity within the current fixed window, and a connection that exceeds its Event_Budget in each of 5 consecutive 1-second windows is always disconnected while an isolated single-window violation never causes a disconnect.

**Validates: Requirements 35.6, 40.1, 40.2, 40.3, 40.4, 40.5, 40.6, 40.7, 4.7, 28.13, 38.7**

### Property 42: Broadcast views never leak forbidden fields

For any Room state and any recipient Player, the serialized broadcast view sent to that Player never contains any other Player's Player_Token, token hash, or Typed_Buffer contents, while the recipient's own Typed_Buffer may be included.

**Validates: Requirements 33.4**

### Property 43: Per-Room event ordering is deterministic

For any set of events submitted concurrently to one Room's queue, the order in which the Room's worker assigns Room_Queue_Sequence values and applies their effects is a deterministic function of dequeue order, and replaying the same dequeue order against the same starting state always yields the same resulting state.

**Validates: Requirements 33.6**

### Property 44: Authentication gates every protected surface

For any HTTP route other than registration and the operational endpoints, and for any Realtime_Channel handshake or event, a request is processed only when it carries a Player_Token whose hash matches a stored `token_hash`; otherwise it is rejected (HTTP 401, or handshake/connection refusal) without being routed to any domain logic.

**Validates: Requirements 35.1, 35.2, 35.3, 35.7, 38.8**

### Property 45: Unknown or malformed Match references never mutate state

For any Keystroke or activation request naming a Match_Id that is neither the Room's Current_Match nor a recorded Closed_Match, the request is always rejected with WRONG_MATCH and leaves all Room, Match, and Player state unchanged; for any request naming a recorded Closed_Match, it is always rejected with MATCH_CLOSED, including after the Room has returned to LOBBY.

**Validates: Requirements 9.12, 14.8, 16.11, 33.3**

### Property 46: Reconciliation always converges to the authoritative buffer (frontend)

For any predicted client-side Typed_Buffer built from a sequence of locally-applied Keystrokes and any authoritative Typed_Buffer received in an acknowledgement or rejection for the same Sequence_Number, if the two differ at any position (including a same-length content difference), the client's displayed text is always replaced by the authoritative buffer, and pending (unacknowledged) Keystrokes are always shown as pending until individually resolved.

**Validates: Requirements 36.14, 36.15, 36.16**

### Property 47: Sequence continuation never reuses a consumed number (frontend)

For any rejection reason received by the client, the client's next outgoing Keystroke always carries a new Event_Id and a Sequence_Number equal to the last Consumed_Sequence_Number plus 1, and a Sequence_Number is only ever reused by the client for a retransmission with the identical original Event_Id, never for a new physical key press.

**Validates: Requirements 14.4, 36.15, 36.19**

### Property 48: Matchmaking pairs the two earliest entries (FIFO)

For any sequence of enqueue, cancel and re-insert operations on the Matchmaking_Queue, whenever at least 2 entries exist `pop_pair` returns exactly the 2 entries with the smallest `(enqueued_at, arrival_seq)` keys, in that order, and leaves all other entries in their original relative order; with fewer than 2 entries it returns nothing and changes nothing.

**Validates: Requirements 42.10, 42.11**

### Property 49: No Player is in two places at once

For any sequence of `find_match`, `cancel_match_search`, `create_room`, `join_room`, `leave_room`, disconnect and pairing operations across any set of Players, every Player is at all times in at most one of: one Room, or one Queue_Entry; a Player holding a Queue_Entry is rejected by `create_room` and `join_room`, and a Player in a Room is rejected by `find_match`, in both cases without any state change.

**Validates: Requirements 42.1, 42.2, 42.4, 42.5, 3.2**

### Property 50: Cancel, repeated find and disconnect are idempotent and removing

For any Player and any queue state, a second `find_match` leaves the queue and the Player's enqueue time unchanged, `cancel_match_search` and a channel close both leave the Player with no Queue_Entry, and repeating `cancel_match_search` changes nothing further.

**Validates: Requirements 42.3, 42.7, 42.8, 42.9**

### Property 51: Re-queue preserves queue position

For any queue state and any pair popped from it, re-inserting the remaining Player's entry places it before every entry whose enqueue key is later and after every entry whose enqueue key is earlier, so that the resulting order equals the order sorted by `(enqueued_at, arrival_seq)`; the departed Player never appears in the queue.

**Validates: Requirements 42.14**

### Property 52: Matchmade Rooms cannot be joined by code and stay at two members

For any Matchmade_Room in any Room_State and any join request naming its Room_Code, the request is rejected with `room_not_found` and the membership is unchanged, and the Room never holds more than 2 members.

**Validates: Requirements 42.15**

## Testing Strategy

### Dual Testing Approach

Unit tests cover specific examples, UI/infrastructure behavior, and edge cases that are not meaningfully universal (e.g., exact static config values, specific screen navigation, exact log line contents). Property-based tests cover the 52 universal properties above, each implemented as a single property-based test per the Property Test Configuration below. Together they give both concrete regression coverage and broad input-space coverage for the typing engine, power engine, economy engine, rate limiters, and frontend reconciliation logic — the modules where input variation is large and bugs are easy to miss with hand-picked examples.

### Property-Based Testing Configuration

- **Backend library: Hypothesis** (Python). Each of Properties 1-45 and 48-52 is implemented as one `@given(...)`-decorated test with `@settings(max_examples=100)` or higher, generating random Usernames, Room membership lists, Typed_Buffers, Keystroke sequences, Effect combinations, ledger histories, and rate-limiter timings as appropriate. Tests that need wall/monotonic time use Hypothesis-generated floats fed into the pure functions directly (no real sleeping), since the engines take `now` as an explicit parameter.
- **Frontend library: fast-check** (TypeScript), used with Vitest. Properties 46-47 are implemented against `reconciliation.ts` and `sequenceTracker.ts` directly as pure-function property tests, generating random predicted/authoritative buffer pairs and random rejection-reason sequences.
- Each property test is tagged with a comment referencing its design property, in the format: `# Feature: hextype-mvp, Property {number}: {property title}` (Python) / `// Feature: hextype-mvp, Property {number}: {property title}` (TypeScript).
- Properties 29 and 22 (validation precedence) are implemented via a generator that independently randomizes each precondition flag/boolean and asserts the returned reason matches whichever precondition in the fixed order is first false — this is the standard technique for testing ordered-precedence validators.
- Property 43 (per-Room ordering determinism) is tested by replaying a fixed random event list through the pure reducer twice and asserting identical resulting state, and by asserting Room_Queue_Sequence strictly increases by one per dequeue regardless of enqueue order.

### Unit and Example-Based Tests

- Static/config checks: Passage_Library size/length/charset (8.1), Reward_Table/Price_Table defaults (25.8, 27.2), startup config validation failure modes (27.3 examples), token byte-length (1.7).
- Time-driven examples with a fake/injectable clock: idle room cleanup after 10 minutes (3.4), rematch/30s results timeout (6.5), disconnect grace period expiry in LOBBY vs RACING (23.4, 23.5), Post_Finish_Window and Max_Race_Duration closure (9.5, 9.6), unpaid-match reprocessing loop cadence (39.5), heartbeat-based disconnect detection (23.6).
- UI/navigation/visual checks (React Testing Library, snapshot where useful): screen presence and routing (31.x), horror theme checklist — background luminance ≤ 0.10, contrast ratios ≥ 4.5:1, one icon per Power, themed error copy (32.1-32.7), reduced-motion fallback (32.4), Alt+1..4 shortcut bindings (31.7).
- Concurrency/integration tests against a real test Postgres instance: concurrent purchases exhausting a balance (28.10), concurrent reward processing for the same Match (26.5), reward cap enforcement across two concurrent Matches for the same Player (property 38, integration variant), ledger unique-constraint rejection of a duplicate reference key (26.4), DB write failure + 3-retry behavior (26.10).
- Socket.IO integration tests using a `python-socketio` test client: handshake auth rejection, full room-create → join → ready → countdown → race → finish → results flow, reconnection within/after grace period, resync protocol, all four Powers end-to-end including the 11-row interaction matrix as explicit integration scenarios (one test per row, as a cross-check against the composite property tests).
- Security/abuse tests: registration and invalid-token rate limiting (35.6), per-operation fixed-window limits (Req 40) exercised end-to-end over the real Socket.IO/HTTP layer, origin allow-list rejection, RLS policy check (attempt a direct anon-key read/write against each table in a test Supabase project and assert denial), secret-redaction check on log output and error responses (34.9).
- Load test (Req 33.5): a scripted load harness (e.g. Locust, or a custom `asyncio` + `python-socketio` client swarm) simulating 20 concurrent 4-player Rooms in RACING, asserting the 95th-percentile keystroke acknowledgement and progress-broadcast latency stays at or below 250ms / 500ms respectively.
- Frontend component tests (Vitest + React Testing Library): typing input discarding paste/composition/auto-repeat events (14.1, 14.2), effect overlays rendering per Power, reconnecting banner, themed error display. Playwright is optional for a small number of true end-to-end smoke flows (create room → race → results) if time permits; not required for correctness coverage, which is carried by the property and integration tests above.

Suggested tooling: `pytest`, `pytest-asyncio`, `Hypothesis`, `python-socketio` test client, a disposable/test Supabase (or local Postgres) instance for integration tests, `Vitest`, `React Testing Library`, `fast-check`, optional `Playwright`.

## HTTP API

All routes except `POST /api/register`, `GET /health`, and `GET /ready` require header `Authorization: Bearer <player_token>` (Req 35.4). All error responses share the shape `{"error_code": string, "message": string}`.

| Method | Path | Auth | Request | Success Response | Error Cases |
|---|---|---|---|---|---|
| POST | `/api/register` | none | `{"username": string}` or `{"username": string, "player_token": string}` (re-registration attempt) | 201 `{"player_token": string, "player_id": uuid, "username": string, "coin_balance": int, "inventory": {power: int, ...}}` | 400 invalid username format (Req 1.2); 409 `username_taken` (Req 1.3); 429 rate limited (Req 35.6) |
| GET | `/api/me` | token | — | 200 `{"player_id": uuid, "username": string, "coin_balance": int, "inventory": {...}}` | 401 invalid/missing token (Req 1.5, 35.1) |
| GET | `/api/shop` | token | — | 200 `{"prices": {power: int, ...}, "durations": {power: seconds, ...}}` | 401 |
| GET | `/api/inventory` | token | — | 200 `{"inventory": {power: int, ...}}` | 401 |
| POST | `/api/purchases` | token | `{"purchase_id": string, "power": string, "quantity": int}` | 200 `{"coin_balance": int, "inventory": {...}, "capped": false}` or replayed-idempotent 200 | 400 invalid purchase id/power/quantity; 402 `insufficient_balance`; 409 `purchase_id_conflict`; 423 `in_match` (Req 28.12); 429 rate limited (Req 40.6); 401 |
| GET | `/api/stats` | token | — | 200 `{"matches_played": int, "wins": int, "win_rate": number, "best_wpm": number, "average_wpm": number, "average_accuracy": number, "total_coins_earned": int}` | 401 |
| GET | `/api/matches?limit=20` | token | — | 200 `{"matches": [{"match_id": uuid, "date": string, "placement": int, "wpm": number, "accuracy": number, "player_count": int, "coins_granted": int, "result": "FINISHED"\|"DNF"}]}` | 401 |
| GET | `/health` | none | — | 200 `{"status":"ok"}` | 405 for non-GET/HEAD |
| GET | `/ready` | none | — | 200 `{"status":"ready"}` | 503 `{"status":"not_ready"}`; 405 |

Room creation/joining, Ready toggling, and everything inside a Match are Socket.IO-only (see below) because they are inherently real-time and session-bound; duplicating them as HTTP endpoints would add a second authority path and risk divergence from the single per-Room queue, contradicting Req 33.6.

## Socket.IO Event Contracts

### Connection and Handshake

- Handshake auth payload (not query string, not URL — Req 35.4): `{"player_token": string}` passed via the `auth` option of the Socket.IO client. The server's `connect` handler verifies the token hash (constant-time compare) before accepting the connection; failure refuses the connection (Req 35.2).
- On a second connection with the same token, the server rebinds the Player to the new `sid` and force-disconnects the previous `sid` (Req 23.7).

### Client → Server Events

| Event | Payload | Ack/Response | Rejection reasons |
|---|---|---|---|
| `create_room` | `{}` | `{"room_code": string, "room_state": "LOBBY", "members": [...]}` | `already_in_room` (Req 3.3) |
| `join_room` | `{"room_code": string}` | `{"room_code": string, "room_state": "LOBBY", "members": [...]}` | `room_not_found`, `room_full`, `match_in_progress`, `already_in_room`, `rate_limited` (Req 4, 40.4) |
| `leave_room` | `{}` | `{"ok": true}` | — |
| `toggle_ready` | `{"ready": bool}` | `{"ok": true}` | — |
| `keystroke` | `{"match_id": uuid, "event_id": string, "sequence_number": int, "key": string}` (`key` is one printable ASCII char or `"BACKSPACE"`) | ack: `{"event_id","sequence_number","outcome": "APPLIED"\|"ARMED"\|"NO_OP","typed_buffer": [...], "correct_prefix_len": int, "armed_character": string\|null, "last_consumed_sequence": int}` | `{"event_id","sequence_number","last_consumed_sequence","reason": RejectionReason, "typed_buffer"?: [...]}` — reasons: `NOT_MEMBER, WRONG_MATCH, MATCH_CLOSED, NOT_RACING, PLAYER_FINISHED, PLAYER_DNF, DUPLICATE_EVENT, STALE_SEQUENCE, SEQUENCE_GAP, INVALID_KEY, RATE_LIMITED` |
| `activate_power` | `{"match_id": uuid, "activation_request_id": string, "power": string, "target_player_id": uuid}` | `{"power","target_player_id","start_time","expiry_time"}` | reasons: `NOT_MEMBER, WRONG_MATCH, MATCH_CLOSED, DUPLICATE_REQUEST, RATE_LIMITED, INVALID_POWER, NOT_RACING, CASTER_FINISHED, CASTER_DNF, INVALID_TARGET, TARGET_UNAVAILABLE, COOLDOWN, NO_CHARGE, ALREADY_ACTIVE` *(superseded by Requirement 45: `target_player_id` is omitted for Self_Powers and the reasons add `NOT_IN_LOADOUT`, `NO_ACTIVE_CURSE`; see the amendment section)* |
| `set_loadout` *(new, Requirement 45.6)* | `{"powers": string[]}` (0-4 distinct Power constants, LOBBY only) | `{"powers": string[]}` | `LOADOUT_INVALID`, `NOT_IN_LOBBY` |
| `resync` | `{"match_id": uuid}` | `{"typed_buffer": [...], "last_consumed_sequence": int, "armed_character": string\|null, "room_state","match_state","players": [...], "effects": [...]}` | `rate_limited` (max 1/sec, Req 40.5) |
| `request_rematch` | `{}` | `{"ok": true}` | — |

### Server → Client Events (broadcasts / pushes)

| Event | Payload | Trigger |
|---|---|---|
| `room_state` | `{"room_code","room_state","members": [{"player_id","username","ready","host": bool, "connected": bool}], "current_match_id": uuid\|null}` | membership/ready/state changes (Req 5.1, 5.2) |
| `match_countdown` | `{"match_id","passage_text","countdown_deadline": epoch_ms,"server_time": epoch_ms}` | Req 7.1 |
| `countdown_cancelled` | `{"reason": string}` | Req 7.5 |
| `match_started` | `{"match_id","start_time": epoch_ms}` | Req 7.3 |
| `progress_update` | `{"players": [{"player_id","progress": number,"wpm": number,"accuracy": number,"status": "ACTIVE"\|"FINISHED"\|"DNF"}]}` | throttled ≤ every 100ms (Req 12.3) |
| `player_finished` | `{"player_id","finish_order_key_rank": int,"wpm","accuracy"}` | Req 9.1 |
| `winner_declared` | `{"player_id"}` | Req 9.2 |
| `effect_started` / `effect_expired` | `{"power","caster_id","target_id","start_time","expiry_time"}` | Req 15.4, 17.1 |
| `match_results` | `{"match_id","winner_id": uuid\|null,"players": [{"player_id","rank","result","wpm","accuracy","coins_granted"}]}` | Req 9.7, 31.5 |
| `room_returned_to_lobby` | `{"room_code","members": [...]}` | Req 6.5 |
| `player_disconnected` / `player_reconnected` | `{"player_id"}` | Req 23.1, 24.1 |
| `room_lost` | `{"coin_balance": int,"inventory": {...}}` | Req 39.2, after restart |
| `event_budget_exceeded` | `{}` | Req 40.2, at most one per interval |

Matchmaking events (Requirement 42) are specified in the section "Public Matchmaking" below: client to server `find_match` and `cancel_match_search`, server to client `match_search_status` and `match_found`.

All event payload models are defined once in `schemas/socketio_schemas.py` (backend) and mirrored in `frontend/src/types/domain.ts`; both are generated from (or checked against) the same field list to avoid drift — a lightweight JSON-schema or TypeScript-from-pydantic export script is acceptable but not required for the MVP.

## Public Matchmaking (Requirement 42)

### Approach

Public 1-vs-1 matchmaking is an in-memory FIFO queue inside the single backend process. There is no Redis, no new table and no new HTTP route. A pairing produces an ordinary `Room` flagged `matchmade=True`, so the per-Room worker, the countdown, the match, the rewards and the rematch all run through the existing code paths. Only four things are new: the queue, the match-found delay timer, the matchmade flag and the associated guards.

### Components

| Component | File | Responsibility |
|---|---|---|
| `MatchmakingQueue` (pure) | `domain/matchmaking.py` | Ordered list of `QueueEntry(player_id, username, enqueued_at (monotonic), enqueued_wall_ms, arrival_seq)`. Pure operations: `enqueue`, `cancel`, `contains`, `pop_pair`, `reinsert_by_enqueue_time`. Takes `now` as a parameter, no I/O. |
| `MatchmakingService` | `services/matchmaking_service.py` | Owns the queue instance and one `asyncio.Lock`. Applies eligibility (consults `RoomRegistry.room_code_of`), the event rate limit (`FixedWindowCounterState`, key per Player), pairing, re-queue, and logging. Calls `RoomService.create_matchmade_room`. |
| `Room.matchmade` and `Room.match_found_pending` | `domain/room.py` | Flags set on creation. `RoomRegistry.join_room` raises `RoomNotFound` for a matchmade Room. `RoomRegistry.create_matchmade_room(a, b, now)` registers both members in one step (single-room index updated for both) and makes the earlier entry Host. |
| Match-found timer | `services/room_service.py` | New event kind `MATCH_FOUND_END`, scheduled like `COUNTDOWN_END` (same `_schedule_timer`, stale detection by `match_found_pending`). Its worker handler sets both Ready flags and calls the existing `_maybe_start_countdown`. |
| Leave during delay | `services/room_service.py` (`_h_leave`, `_h_channel_lost`) | When `room.match_found_pending` and a member leaves or loses the channel, the handler deletes the Room and returns the remaining member for re-queue (see Failure Handling). |
| Disconnect hook | `realtime/connection_lifecycle.py` | `on_disconnect` first calls `MatchmakingService.remove_on_disconnect(player_id)`. If the Player's Room has `match_found_pending`, the leave path above runs at once instead of starting a Disconnect_Grace_Period. |
| Handlers | `realtime/handlers_matchmaking.py` | `find_match`, `cancel_match_search`. Registered next to `register_room_handlers`. They enter the Socket.IO room of the new Matchmade_Room for both `sid` values. |
| Guards in room handlers | `realtime/handlers_room.py` | `create_room` and `join_room` call `MatchmakingService.is_searching(player_id)` first and answer `already_searching`. |
| Config | `config.py` | `match_found_delay_seconds` (default 2), `matchmaking_event_limit` (10), `matchmaking_event_window_seconds` (60). Validated at startup like the other values (Req 27.3). |

### Flow

```mermaid
sequenceDiagram
    participant A as Client A
    participant B as Client B
    participant H as handlers_matchmaking
    participant M as MatchmakingService
    participant R as RoomService
    participant W as Room Worker

    A->>H: find_match
    H->>M: enqueue(A)
    M-->>A: match_search_status SEARCHING (searching_since_ms, server_time_ms)
    B->>H: find_match
    H->>M: enqueue(B)
    M->>M: pop_pair() -> (A, B) FIFO
    M->>R: create_matchmade_room(A, B)
    R-->>A: match_found (room_code, opponent_username, delay, countdown_starts_at_ms)
    R-->>B: match_found
    R->>W: schedule MATCH_FOUND_END after delay
    W->>W: set Ready for A and B, start_countdown (Req 7.1)
    W-->>A: match_countdown (existing event)
    W-->>B: match_countdown
```

### Socket.IO Contracts

| Direction | Event | Payload | Ack / notes |
|---|---|---|---|
| C to S | `find_match` | `{}` (any other field is ignored) | `{"ok": true, "status": "SEARCHING", "searching_since_ms": int, "server_time_ms": int}`. Idempotent. Errors: `already_in_room` (with `room_code`), `rate_limited`. |
| C to S | `cancel_match_search` | `{}` | `{"ok": true, "status": "IDLE"}`. Idempotent. Error: `rate_limited`. |
| S to C | `match_search_status` | `{"status": "SEARCHING"\|"IDLE", "searching_since_ms": int\|null, "server_time_ms": int, "reason": "cancelled"\|"not_searching"\|"opponent_left"\|null}` | On acceptance, on cancel, on re-queue (SEARCHING, `opponent_left`) and once per established channel (IDLE, `not_searching`). No per-second push. |
| S to C | `match_found` | `{"room_code": string, "opponent_username": string, "match_found_delay_seconds": int, "countdown_starts_at_ms": int, "server_time_ms": int}` | Sent to each member right after Room creation, followed by `room_state`. |
| existing | `create_room`, `join_room` | unchanged | New error `already_searching`. `join_room` for a matchmade code returns `room_not_found`. |

New error codes: `already_searching` (create_room, join_room while searching). `rate_limited` reuses the existing code. The client shows elapsed time as `now_server - searching_since_ms`, where `now_server = Date.now() + clock_offset` from `useClockOffset`, recomputed locally once per second.

### Queue Rules (pure)

- Order key is `(enqueued_at, arrival_seq)`. `pop_pair()` returns the 2 smallest keys, or none if fewer than 2 entries exist.
- `enqueue` rejects a player already in the queue (idempotent no-op returning the existing entry).
- `reinsert_by_enqueue_time(entry)` inserts a previously popped entry at its original position, so a re-queued Player is ahead of every later entry. If another entry is waiting, the pairing runs immediately after the re-insert.
- The service holds one lock, so `enqueue + pop_pair + create_matchmade_room` is atomic with respect to other queue operations. The Room creation itself does not need the Room worker, because the Room has no worker events yet.

### Failure Handling

- **Disconnect while searching**: `remove_on_disconnect` removes the entry with no grace period (Req 42.9).
- **Opponent leaves or disconnects during the match-found delay**: the Room is deleted (`discard_room`), the remaining member's entry is re-inserted by original enqueue time, `match_search_status` (SEARCHING, `opponent_left`) is sent, and pairing is retried. The departed Player is not re-queued.
- **Server restart**: the queue and all Rooms vanish. On the next handshake the server sends `match_search_status` (IDLE, `not_searching`). The client shows the landing page with a themed "signal lost" notice.
- **Race between cancel and pairing**: both run under the service lock. The first operation wins. A cancel arriving after the pairing receives IDLE and the client then receives `match_found`, which the client handles by navigating to the Room (the client treats `match_found` as authoritative over a local "cancelled" state).
- **Matchmade Room with a lone member after a match**: stays in LOBBY. `join_room` by code stays rejected, so the member leaves and uses "Find new match" (`leave_room`, then `find_match`).
- **Purchases**: `RoomService.is_player_in_active_match` is unchanged. Searching or match-found-delay Players pass it, as required by Req 42.19.

### Testing

- Pure properties for the queue (Properties 48 to 52) with Hypothesis.
- Service tests with an injected clock and sleep: pairing, re-queue, match-found timer, rate limit, disconnect hook.
- One end-to-end Socket.IO integration test: two clients `find_match`, receive `match_found`, receive `match_countdown` after the delay with no Ready, race, results, rematch, leave and `find_match` again. Additional cases: cancel, disconnect while searching, opponent leaves during the delay, join by code rejected, `already_searching`, restart notice.

## Frontend Art Direction: THE MIDNIGHT FREQUENCY

> **Superseded by Requirement 44 (see the section RED ROOM Frontend).** The component names, screens and state wiring below remain the base. The visual tokens, typefaces and texture rules of this section are replaced.

Concept: a haunted shortwave broadcast station (analog horror, abandoned broadcast station, underground typing arena). Central principle: haunted everywhere except the typing experience itself. The shell, lobby, results and shop carry the theme. The arena keeps the Passage calm, legible and the focal point.

### Design Tokens (`theme/palette.ts`, `theme/tailwind.config.ts`, `index.css`)

| Token | Value | Use |
|---|---|---|
| `bg` | #0B0F0D | Screen background (relative luminance below 0.10) |
| `surface` | #121815 | Panels |
| `raised` | #1A211C | Raised panels, inputs, hover |
| `border` | #2A352D | Dividers and outlines |
| `text` | #E4E0D3 | Body and typing text (contrast above 4.5:1 on all three backgrounds) |
| `text-muted` | #8D968B | Secondary text (checked at 4.5:1 on `bg` and `surface`; used only at sizes and surfaces where the check passes) |
| `accent` | #C4D59C | Primary accent (phosphor green): focus, cursor, active navigation |
| `warn` | #D19A59 | Countdown and warnings (amber) |
| `danger` | #C26A5C | Errors and mistakes (oxide red) |

Contrast and luminance are verified by a unit test over the token file (Task 20.13), so the measurable criteria of Requirement 32 cannot regress.

### Typography

Space Grotesk for headings and interface (one display typeface for every heading). IBM Plex Mono for the Passage, the Typed_Buffer, Room_Codes, numbers and technical labels. `font-variant-numeric: tabular-nums` on WPM, timers, Accuracy, statistics and the Coin balance. Fonts are self-hosted through `@fontsource` packages so no third-party request is made at runtime. Gameplay text never uses decorative type.

### Texture and Motion Rules (`theme/motion.ts`, `useReducedMotion`)

- A static grain and scanline overlay (CSS background image on a fixed pseudo-element with `pointer-events: none`) at an opacity chosen so body text still passes 4.5:1 (checked in the token test with the overlay colour composited at maximum opacity). The overlay is not applied inside the typing area.
- Allowed motion: fades, a slow single sweep on the match-found state, a steady (non-random) pulse on the searching indicator, power cues of Req 32.2. Forbidden: continuous flicker, screen shake, random glitch. Under `prefers-reduced-motion` all motion becomes static or a short fade, including the FLIP and FOG cues.
- No fabricated data. Development fixtures live in `src/dev/` and are imported only behind `import.meta.env.DEV` dynamic imports so the production build excludes them.

### App Shell (`App.tsx`, `state/nav.ts`, new `components/shell/AppShell.tsx`, `NavBar.tsx`, `BalanceBadge.tsx`)

Header: product mark, primary navigation PLAY, ARMORY, ARCHIVE, PROFILE, and the Coin balance (from the session slice, refreshed from server messages). PLAY owns the room flow, so while the Player is in COUNTDOWN or RACING the navigation is hidden on the arena and the arena owns the full viewport. `nav.ts` gains the screens `searching`, `matchFound` and `profile`. Room_State changes and `match_found` still drive navigation within 500 ms (Req 31.4).

### Screen Layouts

| Screen (themed name) | File | Layout |
|---|---|---|
| Landing / Station | `pages/LandingPage.tsx` | Station panel with a primary "FIND MATCH" action, secondary "CREATE ROOM" and "JOIN WITH CODE" actions. Username, short stat line (from `/api/stats`, hidden if unavailable). No fabricated "players online" counter. |
| Searching | `pages/SearchingPage.tsx` (new) | Centered "SCANNING FREQUENCIES" panel, steady pulse indicator, elapsed time in IBM Plex Mono derived from server timestamps, "CANCEL" action. Balance and navigation remain visible, ARMORY stays usable (Req 42.19). |
| Match found | `pages/MatchFoundPage.tsx` (new) | "FREQUENCY LOCKED" heading, both Usernames, a single sweep line, a countdown to the planned start from `countdown_starts_at_ms` with offset. Transitions to the arena when `match_countdown` arrives. |
| Lobby / Frequency Room | `pages/LobbyPage.tsx`, `components/lobby/*` | Room_Code in Plex Mono, member list with Ready state, Ready toggle, Leave. For a matchmade Room: "FIND NEW MATCH" (leave then find) is shown after a match, and the code is shown without a copy-and-share prompt. |
| Arena | `pages/TypingArenaPage.tsx`, `components/arena/*`, `components/powers/*` | The Passage is the focal point (largest element, Plex Mono, generous line height, centered column). Progress lanes above, local WPM, Accuracy and timer in tabular numerals to the side, power bar below. Effects keep the existing overlays. No texture overlay on the Passage. |
| Armory | `pages/ShopPage.tsx`, `components/shop/*` | Four Power cards with icon, duration, price, owned charges, quantity picker, balance. |
| Results / Transmission Archived | `pages/MatchResultsPage.tsx`, `components/results/*` | Winner or "NO WINNER" notice, table with rank, Username, WPM, Accuracy, finish time (race duration from the server) or DNF, Coins granted. Local panel: rewards actually received (granted amount, with a "capped" marker when truncated). Actions: REMATCH, RETURN TO STATION, and FIND NEW MATCH for a matchmade Room. |
| Archive | `pages/StatisticsPage.tsx`, `components/stats/*` | Summary tiles and the 20-row history table, themed empty state. |
| Profile | `pages/ProfilePage.tsx` (new) | Username, Coin balance, Inventory per Power (data from `/api/me` and `/api/inventory`), SIGN OUT (removes the token through `api/tokenStorage.ts`, resets the store, returns to username entry). No new endpoint. |

### Component Inventory (new and changed, mapped to existing files)

- New: `components/shell/AppShell.tsx`, `NavBar.tsx`, `BalanceBadge.tsx`; `components/matchmaking/SearchTimer.tsx`, `OpponentCard.tsx`; `pages/SearchingPage.tsx`, `MatchFoundPage.tsx`, `ProfilePage.tsx`; `realtime/matchmaking.ts` (emit helpers); `components/common/Texture.tsx`.
- Changed: `theme/palette.ts`, `theme/tailwind.config.ts`, `theme/motion.ts`, `index.css` (tokens, fonts, texture); `state/store.ts` (matchmaking slice: `searching`, `searchingSinceMs`, `matchFound`, `searchNotice`), `realtime/eventHandlers.ts` (`match_search_status`, `match_found`), `types/domain.ts`, `state/nav.ts`, `App.tsx`, `pages/LandingPage.tsx`, `CreateJoinRoomPage.tsx`, `LobbyPage.tsx`, `TypingArenaPage.tsx`, `ShopPage.tsx`, `MatchResultsPage.tsx`, `StatisticsPage.tsx`, `components/common/errorCopy.ts` (adds `already_searching`, search-lost copy), `ThemedError.tsx`, `ReconnectingBanner.tsx`, `ConnectionNotice.tsx`.
- Unchanged logic: `realtime/reconciliation.ts`, `sequenceTracker.ts`, `clockSync.ts`, `hooks/useKeystrokeSession.ts`, `components/arena/TypingInput.tsx` behaviour (restyled only).

## Backend Keystroke Pipeline (S1-S11) — Reference Algorithm

```
function process_keystroke(ctx, event):
    # S1: Realtime_Channel binding and Room membership
    if ctx.sid not bound to a Room member: return reject(NOT_MEMBER)            # no seq consumed

    # S2: Match_Id, Match_State and Player status (fixed precedence)
    if event.match_id is not current_match and not in closed_match_ids: return reject(WRONG_MATCH)
    if event.match_id in closed_match_ids: return reject(MATCH_CLOSED)
    if current_match.state == COUNTDOWN: return reject(NOT_RACING)
    if player.status == FINISHED: return reject(PLAYER_FINISHED)
    if player.status == DNF: return reject(PLAYER_DNF)                          # no seq consumed for any of S2

    # S3: sequence and duplicate check
    if event.event_id in player.seen_event_ids:
        return reject(DUPLICATE_EVENT, echo=player.seen_event_ids[event.event_id])   # no seq consumed
    if event.sequence_number <= player.last_consumed_sequence:
        return reject(STALE_SEQUENCE)                                           # no seq consumed
    if event.sequence_number > player.last_consumed_sequence + 1:
        return reject(SEQUENCE_GAP)                                             # no seq consumed
    # From here on, the sequence number WILL be consumed no matter the outcome.
    consume_sequence(player, event.sequence_number)
    record_event_id(player, event.event_id)   # outcome recorded after step S11 below

    # S4: key validity
    if not (event.key == "BACKSPACE" or (len(event.key) == 1 and 32 <= ord(event.key) <= 126)):
        return finalize(event, reject(INVALID_KEY))

    # S5: rate limit
    ok, player.rate_bucket = try_consume(player.rate_bucket, now)
    if not ok:
        return finalize(event, reject(RATE_LIMITED))

    # S6: removal of expired Effects (lazy expiry; purely a function of `now`, no buffer mutation)
    active = { power: effect_active(e, now) for power, e in player.effects_by_power.items() }

    # S7: Backspace
    if event.key == "BACKSPACE":
        result = apply_backspace(player.typing_state)          # Req 11
        return finalize(event, result)   # outcome APPLIED or NO_OP; clears armed_character always

    # S8: DOUBLE_TAP_CURSE pairing (only reached for printable keys)
    if active[DOUBLE_TAP_CURSE] and active[PHANTOM_FINGERS]:
        return finalize(event, apply_double_tap_plus_phantom(player.typing_state, event.key))     # Req 22.6-22.9
    if active[DOUBLE_TAP_CURSE]:
        return finalize(event, apply_double_tap_only(player.typing_state, passage, event.key))    # Req 19

    # S9: PHANTOM_FINGERS placeholder (DT not active, already handled above)
    if active[PHANTOM_FINGERS]:
        return finalize(event, apply_phantom_fingers_only(player.typing_state))                   # Req 21

    # S10: normal typing rules
    result = apply_normal_typing(player.typing_state, passage, event.key)                          # Req 10
    return finalize(event, result)

    # S11 (inside finalize): Finish detection + acknowledgement construction
    def finalize(event, result):
        if is_finished(result.new_state.typed_buffer, passage):
            mark_finished(player, now)   # records Finish_Order_Key = (now - start_time, room_queue_sequence)
        player.seen_event_ids[event.event_id] = result   # retained until Match closes (Req 36.18)
        return build_ack_or_rejection(result)
```

This mirrors Requirement 36.1's step order exactly; S6-S10 are the "Effect-dependent steps" referenced by Requirement 22.1, and the branch structure directly encodes the 11-row Interaction Matrix (FLIP/FOG never appear in this function because they are presentation-only and never consulted — which is exactly Property 27's input-neutrality guarantee).

## Power Engine Detail

*Superseded by Requirement 45 — see "Power Roster and Original Visual Language (Amendment, Requirements 45-46)" below for the ten-Power engine, Loadout and the migration. The FLIP_CURSE/FOG_OF_FEAR-era detail in this section is retained for history and is not implemented.*

### Effect Model and Expiry

Every `Effect` is `(power, caster_id, target_id, start, expiry)` with `start`/`expiry` in Game_Server_Clock monotonic seconds. Expiry is **lazy**: there is no per-Effect timer task; `effect_active(effect, now)` is evaluated on demand at step S6 of every Keystroke and whenever an `effect_started`/`effect_expired` broadcast is due. A lightweight periodic sweep (every ~1s, piggybacked on the existing progress-broadcast timer) scans each Room's active Effects and emits `effect_expired` to clients whose Effect just crossed its expiry, satisfying Req 17.1's broadcast requirement without a timer per Effect. This keeps the design simple (no per-Effect `asyncio` task to cancel on early termination) while Req 17.5 ("Target Finishes/DNFs/Match FINISHED ends Effects immediately") is implemented by removing the Effect from `active_effects` outright at that moment, which is equivalent to expiry for all downstream reads.

### Activation Validation Order (Req 15.2, verbatim precedence)

| Step | Check | Rejection Reason |
|---|---|---|
| a | sid bound to a Room member | NOT_MEMBER |
| b | Match_Id is Current_Match or Closed_Match | WRONG_MATCH / MATCH_CLOSED |
| c | Activation_Request_Id not already processed | DUPLICATE_REQUEST |
| d | within activation rate limit (Req 40.7) | RATE_LIMITED |
| e | Power is one of the four valid Powers | INVALID_POWER |
| f | Match_State is RACING | NOT_RACING |
| g | Caster not Finished / not DNF | CASTER_FINISHED / CASTER_DNF |
| h | Target satisfies Req 16 (member, not self, not finished/DNF/disconnected) | INVALID_TARGET / TARGET_UNAVAILABLE |
| i | Power_Cooldown elapsed | COOLDOWN |
| j | Caster owns ≥1 charge of that Power | NO_CHARGE |
| k | no existing Effect of same Power on Target | ALREADY_ACTIVE |

On success: deduct one charge (DB write committed before the `effect_started` broadcast, Req 15.8), create the Effect, record `activation_request_id → outcome`, and start the cooldown timer.

### Per-Power Behavior (as specified; no invented variations)

- **FLIP_CURSE** — presentation only. Server never branches on it in the typing pipeline (Property 27). Duration 5s.
- **DOUBLE_TAP_CURSE** — see `apply_double_tap_only` (Req 19, Property 24). Duration 7s.
- **FOG_OF_FEAR** — presentation only, same as FLIP (Property 27). Duration 5s.
- **PHANTOM_FINGERS** — see `apply_phantom_fingers_only` (Req 21, Property 25). Duration 5s.
- **DOUBLE_TAP_CURSE + PHANTOM_FINGERS together** — see `apply_double_tap_plus_phantom` (Req 22.6-22.9, Property 26), a distinct state machine from either Power alone.

### Interaction Matrix (Req 22.18, reproduced for implementation reference)

| # | Active Powers | Keystroke processing | Accuracy | Client presentation |
|---|---|---|---|---|
| 1 | FLIP+DT | Pairing (Req 19); FLIP no effect | registering+wrong press counted, arming not | rotated arena, marker |
| 2 | FLIP+FOG | Normal rules; neither has effect | every appended char counted | rotated + blurred, cursor distinguishable |
| 3 | FLIP+PF | PF placeholder (Req 21); FLIP no effect | nothing counted | rotated, PP glyphs |
| 4 | DT+FOG | Pairing; FOG no effect | as row 1 | blurred, marker |
| 5 | DT+PF | DT+PF pairing (Req 22.6-22.9) | nothing counted | marker + PP glyphs |
| 6 | FOG+PF | PF placeholder; FOG no effect | as row 3 | blurred, cursor ok, PP glyphs |
| 7 | FLIP+DT+FOG | Pairing; FLIP/FOG no effect | as row 1 | rotated+blurred, marker |
| 8 | FLIP+DT+PF | as row 5; FLIP no effect | as row 5 | rotated, marker, PP glyphs |
| 9 | FLIP+FOG+PF | PF placeholder; FLIP/FOG no effect | as row 3 | rotated+blurred, PP glyphs |
| 10 | DT+FOG+PF | as row 5; FOG no effect | as row 5 | blurred, marker, PP glyphs |
| 11 | FLIP+DT+FOG+PF | as row 5; FLIP/FOG no effect | as row 5 | rotated+blurred, marker, PP glyphs |

Implementation note: because the pipeline only ever checks `active[DOUBLE_TAP_CURSE]` and `active[PHANTOM_FINGERS]` at S8/S9 (FLIP/FOG are never read), all 11 rows reduce to exactly 4 code paths (normal / DT-only / PF-only / DT+PF), which is what `process_keystroke` above implements. The table is a derived view for test-case enumeration (one integration test per row), not a separate implementation.

## Economy Engine Detail

### Reward Entitlement and Payment Transaction

```sql
-- Reward payment transaction (one Database transaction per Match, Req 26.2, 26.5)
BEGIN;
  SELECT payment_status FROM matches WHERE match_id = $1 FOR UPDATE;
  -- if already PAID: COMMIT and return previously recorded match_players rows unchanged (Property 38)

  -- lock player rows in ascending player_id order (deterministic lock ordering, Req 26.5)
  SELECT player_id, coin_balance FROM players
    WHERE player_id = ANY($entitled_player_ids_sorted_ascending) FOR UPDATE;

  -- for each player, for each reward_type in ('participation','win','accuracy_bonus') in that fixed order:
  --   granted_in_window := SELECT COALESCE(SUM(granted_amount),0) FROM transaction_ledger
  --                         WHERE player_id = $pid AND entry_type = 'reward'
  --                           AND created_at > now() - interval '60 minutes'
  --   granted := LEAST(requested_amount, GREATEST(0, cap - granted_in_window))
  --   capped  := granted < requested_amount
  --   INSERT INTO transaction_ledger (player_id, reference_key, entry_type, direction,
  --                                   requested_amount, granted_amount, capped)
  --     VALUES ($pid, 'reward:'||$match_id||':'||$pid||':'||$reward_type, 'reward', 'credit',
  --             $requested_amount, $granted, $capped)
  --     ON CONFLICT (reference_key) DO NOTHING;    -- idempotency backstop (Req 26.4)
  --   UPDATE players SET coin_balance = coin_balance + $granted WHERE player_id = $pid;

  -- update match_players rows (rank, result, wpm, accuracy, coins_granted) and lifetime stats aggregates
  UPDATE matches SET payment_status = 'PAID' WHERE match_id = $1;
COMMIT;
```

If the transaction fails, it is retried up to 3 times (Req 26.10); if all retries fail, `payment_status` stays `UNPAID` and the 60-second unpaid-reprocessing background job (Req 39.5) picks it up later — the same code path handles first-attempt payment and reprocessing, which is what makes Property 38's idempotence guarantee apply uniformly to both.

### Purchase Transaction

```sql
BEGIN;
  SELECT coin_balance FROM players WHERE player_id = $1 FOR UPDATE;
  -- check existing purchases row for (player_id, purchase_id):
  --   if found with same (power, quantity): COMMIT and return prior outcome (idempotent replay)
  --   if found with different (power, quantity): ROLLBACK, return purchase_id_conflict
  -- validate power in price table, quantity in [1,10], balance >= price*quantity,
  --   resulting inventory <= 99 cap; on any failure: ROLLBACK, return error, state unchanged
  UPDATE players SET coin_balance = coin_balance - $total_cost WHERE player_id = $1;
  INSERT INTO inventory (player_id, power, charges) VALUES ($1, $power, $qty)
    ON CONFLICT (player_id, power) DO UPDATE SET charges = inventory.charges + $qty;
  INSERT INTO transaction_ledger (player_id, reference_key, entry_type, direction,
                                  requested_amount, granted_amount, capped)
    VALUES ($1, 'purchase:'||$1||':'||$purchase_id, 'purchase', 'debit', $total_cost, $total_cost, false);
  INSERT INTO purchases (player_id, purchase_id, power, quantity, total_cost) VALUES (...);
COMMIT;
```

Both transactions lock the `players` row first, which is what gives Property 35 (no negative balance under concurrency) and Property 38 (reward cap never exceeded across concurrent Matches) their safety: all writers to one Player's balance/ledger are fully serialized by Postgres row-level locking, regardless of how many Rooms or background jobs are concurrently trying to pay that Player.

## Security Architecture

- **Identity**: guest tokens generated with `secrets.token_bytes(32)` (256 bits) encoded as a URL-safe string; stored hashed with SHA-256 (or HMAC-SHA256 with a server-side key, see Open Technical Decisions) in `players.token_hash`; compared with `hmac.compare_digest` for constant time (Req 1.9); returned to the client exactly once, in the registration response body (Req 1.10).
- **HTTP auth**: a FastAPI dependency `require_player(authorization: str = Header(...))` parses the bearer token, hashes it, looks up `players.token_hash`, and raises `HTTPException(401)` on any mismatch; applied to every router except registration and health/ready (Req 35.1, 35.7).
- **Socket.IO auth**: `auth` payload on connect, verified identically before the `sid` is bound to a Player (Req 35.2, 35.3); the token is never placed in a URL or query string (enforced by client convention — Req 35.4 is a client obligation the design documents but cannot itself verify server-side, see Known MVP Limitations carried over from Req 14).
- **CORS / origin allow-list**: FastAPI `CORSMiddleware` and the Socket.IO server's `cors_allowed_origins` are both configured from the same `CORS_ORIGINS` env list (Req 35.5).
- **Trusted forwarded header**: `Network_Address` is read from `request.client.host` directly unless `TRUSTED_FORWARDED_HEADER` is configured (e.g. `X-Forwarded-For`), in which case only that configured header is trusted — never an arbitrary client-supplied header (Req 35.6, 40.4, Glossary Network_Address).
- **Rate limiting** (Req 35.6, 40): implemented with the `FixedWindowCounterState` pure structure keyed by `(identity, operation_class)`, held in the same per-process memory as Room state (no Redis needed — single process). Registration and invalid-token counters are keyed by Network_Address; join/resync/purchase/activation counters are keyed by Player_Id (join additionally by Network_Address); the Realtime_Channel Event_Budget is keyed by `sid`.
- **Database isolation**: RLS enabled on all tables, zero policies for `anon`/`authenticated` (Req 34.3, 34.4); only the backend's direct Postgres connection (service-role-equivalent credentials) can read/write, configured via `DATABASE_URL` env var, never shipped to the frontend (verified by a build-output grep check in CI, Req 34.2).
- **Secret hygiene**: `logging_setup.py` installs a logging filter that redacts any string matching the configured token/connection-string patterns before it reaches any handler (Req 34.9, 38.5); startup aborts with a named-key error (not a value) if `DATABASE_URL` or token-hash key material is missing (Req 34.8).
- **Input validation**: every HTTP body and Socket.IO payload is parsed through a pydantic model first (`schemas/`); malformed shapes are rejected generically before reaching any domain/engine code (Req 33.3).

## Error Handling

### HTTP Error Model

Every non-2xx HTTP response is `{"error_code": string, "message": string}` with a conventional status code (400 validation, 401 unauthenticated, 402 insufficient funds, 403 forbidden, 405 method not allowed, 409 conflict, 423 locked/wrong-state, 429 rate limited, 503 not ready). `message` is safe to show the Player directly (Req 32.7 themed-copy mapping happens client-side keyed by `error_code`); it never contains secrets, stack traces, or internal identifiers beyond what the Player is entitled to see.

### Socket.IO Error Model

Two channels of failure exist:
1. **Per-request rejection** — the event's ack/callback payload carries `{"reason": <enum>, ...context}` as specified in the event contract table; this is the normal, expected path for invalid Keystrokes, activations, purchases, etc., and is never an exception/disconnect.
2. **Connection-level failure** — malformed payload shape (fails pydantic parsing), unauthenticated handshake, or sustained Event_Budget abuse (5 consecutive over-budget seconds) result in the connection being refused or forcibly disconnected; the client's `disconnect`/`connect_error` handlers route to the reconnecting-banner UI and automatic retry (Req 31.9).

### Reconnection, Stale State, and Resync

- Within the Disconnect_Grace_Period, state is frozen (except Effect expiry, which is purely clock-driven and unaffected by connection status — Property 28) and a reconnect with a valid token restores full state including Typed_Buffer, last Consumed_Sequence_Number, Armed_Character, and active Effects with remaining duration (Req 24.1, 24.2, 24.6).
- A client that cannot reconcile a rejection (no buffer included) or that times out awaiting an ack/rejection for 2 seconds requests `resync`, which returns the full authoritative snapshot; the client discards all unacknowledged Keystrokes without retransmitting and continues from `last_consumed_sequence + 1` (Req 36.16).
- After a server restart, a reconnecting client whose reported `room_code`/`match_id` is unknown to the (now-empty) in-memory registry receives `room_lost` with its persisted balance/inventory and returns to the landing page (Req 39.2) — no Match_Reward, no statistics update, and no charge refund occurs for whatever was in flight (Req 39.3).

### Database Transaction Failures and Retries

Purchase and reward-payment transactions are retried up to 3 times on transient failure (serialization failure, connection drop) with short backoff; if all 3 attempts fail, the purchase leaves the Purchase_Id reusable and state unchanged, and a reward-payment failure leaves `payment_status` at `UNPAID` for pickup by the 60-second reprocessing job (Req 26.10, 39.4, 39.5, 39.8). The reprocessing job runs at most one pass at a time (a simple `asyncio.Lock` guarding the job body, Req 39.7) and logs `match_id`, player count processed, and outcome without secret values (Req 39.9).

### Known MVP Limitations (carried into design, not re-litigated)

- Client-only controls (paste/composition/auto-repeat discarding, Alt-shortcut-only activation) cannot be server-verified; the server's only real defense is the Event_Id/Sequence_Number-per-physical-press contract (Req 14's Known MVP Limitation, unchanged).
- A scripted client replaying distinct, in-order, rate-limit-compliant Keystrokes is indistinguishable from a human; no behavioral anti-cheat is in scope.
- Unpersisted in-flight Rooms/Matches are lost on restart; only persisted Coins/Inventory/purchases/Unpaid_Matches survive, as designed in Requirement 39 and reflected in the "no `rooms` table" decision above.

## Deployment Architecture

```mermaid
graph LR
    subgraph CDN["Static Hosting (Vercel / Netlify / Cloudflare Pages)"]
        FE[React build output]
    end
    subgraph Compute["Single-instance container host (Render / Fly.io / Railway)"]
        BE["FastAPI + python-socketio\n(uvicorn, 1 worker process)"]
    end
    subgraph Supabase["Supabase"]
        PG[(Postgres)]
    end

    Browser -- HTTPS --> FE
    Browser -- HTTPS/WSS --> BE
    BE -- asyncpg over TLS, direct/session-mode connection --> PG
```

- **Frontend**: static build (`vite build`) deployed to any static host; configured with `VITE_API_BASE_URL` and `VITE_SOCKET_URL` env vars pointing at the backend's public HTTPS/WSS origin.
- **Backend**: exactly one `uvicorn` worker process (Req 33.8 — horizontal scaling is explicitly out of scope and would break the in-memory per-Room queue model), deployed to a host that supports long-lived WebSocket connections (Render, Fly.io, Railway, or a plain container on any VM). No sticky-session load balancing is needed because there is only one instance. `python-socketio`'s ASGI app is mounted onto the FastAPI app (`socketio.ASGIApp(sio, other_asgi_app=app)`), served by `uvicorn app.main:asgi_app`.
- **Database**: Supabase Postgres, accessed via the **session-mode** connection string (or a direct, non-pooled connection) rather than the transaction-mode pooler (PgBouncer in transaction mode breaks `SELECT ... FOR UPDATE` held across statements within one logical transaction in some configurations, and breaks prepared-statement caching used by `asyncpg`). For a single-backend-instance MVP, a small `asyncpg` connection pool (e.g. 5-10 connections) against the session-mode endpoint is sufficient and avoids pooler-compatibility pitfalls entirely.
- **Health checks**: the hosting platform's health check hits `GET /ready` (which verifies DB connectivity) for readiness and `GET /health` for liveness, both unauthenticated and rate-limited (Req 38).
- **HTTPS/WSS**: enforced at the hosting platform's edge/proxy; the backend trusts only the configured forwarded header from that specific proxy (Req 35.6, 40.4).
- **Secrets**: `DATABASE_URL` (Supabase connection string with the privileged role), `CORS_ORIGINS`, `TRUSTED_FORWARDED_HEADER`, and the token-hash HMAC key (if HMAC is chosen over plain SHA-256, see Open Technical Decisions) are set as platform environment variables, never committed, never sent to the frontend build.

## Requirements Traceability

| Req | Design Section(s) |
|---|---|
| 1 | Security Architecture (Identity); Database Design (`players` table); HTTP API (`/api/register`, `/api/me`); Property 1-4 |
| 2 | Database Design (`players`, `transaction_ledger`, CHECK constraints); Property 36, 35 |
| 3 | Multiplayer: Room lifecycle; Socket.IO `create_room`; background job (idle cleanup); Property 5, 6 |
| 4 | Socket.IO `join_room`; Property 6, 7, 41 |
| 5 | Room/Match state machine; Socket.IO `toggle_ready`, `room_state`; Property 8, 9 |
| 6 | Room lifecycle; Socket.IO `leave_room`, `room_returned_to_lobby`; Property 10, 11 |
| 7 | Match/Room state machine diagrams; Socket.IO `match_countdown`/`countdown_cancelled`/`match_started`; frontend `clockSync.ts`; Property 12-15 |
| 8 | Database Design (`passages`); Passage selection logic in `match_service.py`; Property 16 |
| 9 | Ranking (`domain/ranking.py`); Match closure background timers; Socket.IO `player_finished`/`winner_declared`/`match_results`; Property 21, 22, 37, 39, 45 |
| 10 | Typing Engine (`domain/typing_engine.py`); Keystroke Pipeline algorithm; Property 17, 19, 20, 22 |
| 11 | Typing Engine (`apply_backspace`); Property 18 |
| 12 | Typing Engine metrics functions; `progress_update` broadcast; Property 19, 20 |
| 13 | Typing Engine `is_finished`; Property 21 |
| 14 | Frontend `TypingInput.tsx` (client-only controls); Keystroke Pipeline S3-S4; Property 22, 47; Known MVP Limitations |
| 15 | Power Engine (activation validation, Effect creation); Database transaction (charge deduction); Property 29-32 |
| 16 | Power Engine targeting; Property 29, 30 |
| 17 | Power Engine Effect Model (lazy expiry, clock purity); Property 28 |
| 18 | Power Engine (FLIP, presentation-only); `EffectOverlay.tsx`; Property 27 |
| 19 | Power Engine `apply_double_tap_only`; Property 24 |
| 20 | Power Engine (FOG, presentation-only); `EffectOverlay.tsx`; Property 27 |
| 21 | Power Engine `apply_phantom_fingers_only`; Property 25 |
| 22 | Power Engine Interaction Matrix; `apply_double_tap_plus_phantom`; Property 26, 27, 28, 45 |
| 23 | Disconnect handling (`Member.disconnect_grace_deadline`, grace timers); Property 11 (fold), Error Handling (Reconnection) |
| 24 | Reconnection flow; Socket.IO `resync`, `room_lost`; Property 13, 46, 47 |
| 25 | Economy Engine `compute_entitlements`; Property 37 |
| 26 | Economy Engine payment transaction; Database Design (reward cap query); Property 38 |
| 27 | Config Loading (`config.py`, `app_config` table); startup validation |
| 28 | Economy Engine purchase transaction; HTTP `/api/purchases`; Property 33-35 |
| 29 | Database Design (`inventory`); Property 32 (fold) |
| 30 | Database Design (`match_players`); HTTP `/api/stats`, `/api/matches`; Testing Strategy (stats aggregation) |
| 31 | Frontend page structure; Socket.IO event bindings; Testing Strategy (UI/navigation) |
| 32 | Frontend `theme/`; Testing Strategy (horror theme checklist) |
| 33 | Architecture (authoritative server, per-Room queue); Property 20, 42, 43, 45; Testing Strategy (load test) |
| 34 | Security Architecture (DB isolation); Database Design (RLS); Database Access Pattern (asyncpg) |
| 35 | Security Architecture (auth, CORS, rate limiting); Property 41, 44 |
| 36 | Keystroke Pipeline algorithm; Socket.IO `keystroke` contract; frontend `reconciliation.ts`, `sequenceTracker.ts`; Property 22, 23, 46, 47 |
| 37 | Rate Limiting (`domain/rate_limit.py` TokenBucket); Property 40 |
| 38 | HTTP API (`/health`, `/ready`); Security Architecture; Property 41 |
| 39 | Backend Project Structure (`background_jobs.py`); Error Handling (restart/reprocessing); Property 38; Deployment |
| 40 | Rate Limiting (`FixedWindowCounterState`, Event_Budget); Property 41 |
| 41 | Out of scope by design; no components implement future-enhancement items (public matchmaking moved to Requirement 42) |
| 42 | Public Matchmaking (queue, service, handlers, match-found timer, Socket.IO contracts); Frontend screens Searching and Match found; Property 48-52 |
| 31 (amended) | Frontend Art Direction: App Shell (PLAY/ARMORY/ARCHIVE/PROFILE, balance), Screen Layouts (Searching, Match found, Profile, Results actions) |
| 32 (amended) | Frontend Art Direction: Design Tokens, Typography, Texture and Motion Rules; token contrast test (Task 20.13) |

## Open Technical Decisions

These are genuine implementation ambiguities not fully pinned down by the requirements. Each has a recommended default; none contradicts an approved requirement.

1. **Token hashing: plain SHA-256 vs HMAC-SHA256 with a server secret.** Requirement 1 says "store only the hash." Plain SHA-256 is sufficient since tokens already have 256 bits of entropy (not a low-entropy password needing a keyed hash to resist offline guessing), but HMAC with a server-side key adds defense in depth if the database alone were ever exfiltrated without the app's secret store. **Recommended default: HMAC-SHA256 with a dedicated `TOKEN_HASH_KEY` env secret**, since it costs nothing extra at this scale and strictly strengthens the Req 34.9/1.6 guarantees.

2. **asyncpg vs psycopg (async, v3).** Both satisfy Req 34.1/34.6's "direct Postgres connection with explicit transactions" requirement. **Recommended default: asyncpg**, for its maturity in `asyncio` codebases and lower overhead; `psycopg3` async is an acceptable substitute with no design impact since the repository layer isolates the driver choice.

3. **Guest token storage on the client: `localStorage` vs a cookie.** Requirement 35.4 only forbids placing the token in a URL; it does not mandate storage mechanism. `localStorage` is simpler (no cookie/CORS/SameSite complexity) and matches the "proof of identity sent in a header/handshake field" model already chosen. **Recommended default: `localStorage`**, read once at app boot and attached to the HTTP `Authorization` header and the Socket.IO `auth` payload.

4. **Socket.IO transport: WebSocket-only vs polling fallback.** `python-socketio`/`socket.io-client` default to upgrading from polling to WebSocket. Given the single-instance deployment and the latency targets (Req 33.5), falling back to long-polling would make the 250ms ack target unreachable for affected clients. **Recommended default: configure the client with `transports: ["websocket"]`** (no polling fallback), accepting that a tiny minority of networks that block WebSocket entirely will be unable to play — acceptable for an MVP given the stack already assumes modern browsers at ≥1024px viewports (Req 32.6).

5. **Passage seed data location.** Requirement 8.1 requires ≥20 passages, 150-300 chars, printable ASCII; it does not say whether they are hand-authored, scraped, or generated. **Recommended default: hand-curated by the Product_Team and checked into `backend/migrations/0002_seed_passages.sql`** as literal SQL `INSERT`s, so the library is reviewable, version-controlled, and requires no runtime generation step or external content license concerns.

6. **Tracking "present at Start_Time" for the participation reward (Req 25.1).** The requirements define Peak_Progress but do not spell out the exact bookkeeping for "was present at Start_Time" for a Player who later disconnects and is removed. **Recommended default: `MatchPlayerState.present_at_start` is set to `true` for every Player who is a Match participant at the moment RACING begins (i.e., every Player in `Match.players` at Start_Time) and is never unset afterward**, so a Player who disconnects mid-race and times out to DNF is still evaluated for participation reward using their last-known Peak_Progress, consistent with "Backspace, Phantom_Placeholders and disconnection cannot erase earned credit" (Glossary, Peak_Progress).

7. **Ack/rejection payload size as the Typed_Buffer grows (Req 36.10-36.12).** Every acknowledgement and several rejection types carry the full Typed_Buffer (≤300 entries). At 4 players this is a small, bounded payload (worst case a few KB of JSON), so no pagination or diffing is required. **Recommended default: send the full buffer every time, as specified**, and treat this as a non-issue at MVP scale; revisit only if Passage length or player count were ever increased well beyond Req 8.1's 150-300 character bound.

8. **Representation of `key` for Backspace in the Socket.IO payload.** The requirements describe "a Backspace Keystroke" abstractly. **Recommended default: the client sends the literal string `"BACKSPACE"` in the `key` field** (rather than, say, a separate boolean flag or event name), keeping one event shape (`keystroke`) for all key types, which simplifies the Event_Id/Sequence_Number bookkeeping that must be uniform across printable and Backspace keys (Req 14.3).

9. **Exact wire encoding of the Typed_Buffer entries.** A `Typed_Buffer` entry is either a character or a Phantom_Placeholder. **Recommended default: `{"c": "<char>"}` for a real character and `{"c": null, "phantom": true}` for a placeholder**, so the client never receives the character hidden behind a placeholder (consistent with Req 21.2's "SHALL NOT store, compare or reveal the character") even transitively through a shared schema field.

10. **Where fixed-window rate-limit counters live relative to Room/Player lifetime.** Several limits (registration, invalid-token, join) are keyed by Network_Address and must outlive any single Room or Player. **Recommended default: a small set of process-global dictionaries in `services/background_jobs.py`'s owning module (or a dedicated `RateLimiterRegistry` singleton), swept periodically to evict expired windows**, keeping this out of per-Room state entirely since it is not Room-scoped data.

11. **Idle-room cleanup trigger mechanism.** Requirement 3.4 requires deleting a Room after 10 minutes with no connected member. **Recommended default: a single global background `asyncio` task that wakes every 30 seconds, scans all Rooms, and deletes any Room whose every member has `sid is None` for ≥10 minutes**, rather than scheduling a per-Room timer, to keep the number of long-lived asyncio tasks bounded and simple to reason about alongside the per-Room worker tasks.


---

# Amendment: Timed Matches, RED ROOM Frontend and Codebase Repair

This amendment restores 120-second timed matches (Requirement 43) and replaces the Midnight Frequency visual direction with the 2D RED ROOM direction (Requirement 44). It supersedes the first-to-finish rules of Requirements 9, 12, 13, 25, 30 and 36 where those requirements say so. Everything else in this document stays approved.

## Codebase Repair Note

The code base is inconsistent because an earlier revert removed timed matches from the specification but only part of the code. Inspection of `d:\hextype` found:

| Area | State found | Repair (task) |
|---|---|---|
| `domain/match.py`, `domain/ranking.py`, `domain/typing_engine.py`, `domain/room.py`, `realtime/broadcast.py`, `repositories/matches_repo.py`, `repositories/stats_repo.py`, `services/economy_service.py`, `services/power_service.py` | Still contain timed code (`MATCH_DEADLINE`/`DEADLINE` close reason, `dnf_correct_chars`, `duration_seconds`, `passage_ids`, `correct_chars`, `TimedClosedMatchResult`, `ranking.TimedEntry`, `begin_racing(timed=True)`) | Keep and complete (22.4 to 22.8) |
| `config.py` | Timed keys missing (`match_duration_seconds`, `min_stream_length`, `racing_disconnect_grace_seconds`, test override) while `main.py` and `room_service.py` read `min_stream_length` and `match_duration_seconds` | Add keys (22.2) |
| `domain/text_stream.py` | Deleted, but `main.py` imports it | Recreate (22.2) |
| `migrations/0005_timed_matches.sql`, `0006_more_passages.sql` | Deleted. Applied in the user's database (columns `matches.duration_seconds`, `matches.passage_ids`, `match_players.correct_chars`, 26 passages) | Restore under the same names, never re-run (22.3) |
| `services/match_service.py` | Has `MATCH_DEADLINE` handler, but `_handle_begin_racing` still uses `max_race_duration_seconds` and the legacy path | Make the timed path the only path (22.6, 22.9) |
| `services/room_service.py`, handlers, schemas, `background_jobs.py` | Mixed timed and legacy branches (`self._timed`) | Single timed path (22.6, 22.7, 22.9) |
| `tests/integration/test_e2e_matchmaking.py` | `SyntaxError` at line 20 (a literal `` `n `` inside an import), so backend test collection fails | Fix first (22.1) |
| Frontend | `src/scene/` tree (`SceneHost`, `PresentationRouter`, `kit/`, `overlay/`), three.js packages (`three`, `@react-three/*`, `postprocessing`, `maath`, `@types/three`, `@gltf-transform/cli`), 3D models and textures in `public/assets/`, Poly Haven entries in `ASSET_CREDITS.md`, tests that reference deleted `bufferDigest`, `layoutStream` and timer helpers, so `npm run typecheck` fails | Remove and rebuild (23) |

Repair rules: (1) first make the hermetic suite collect and pass, then change behaviour; (2) tests that exercise deleted legacy behaviour are deleted or rewritten, not skipped; (3) the migration runner is checked with `missing_migrations` against the real database (read-only) and no DDL is re-run; (4) there is exactly one match path, the timed path.

## Timed Matches

### Configuration

| Key | Default | Validation |
|---|---|---|
| `match_duration_seconds` | 120 | positive integer |
| `min_stream_length` | 3700 | positive integer, must exceed `token_bucket_rate * match_duration_seconds + token_bucket_capacity` (3645 by default); startup refuses otherwise |
| `racing_disconnect_grace_seconds` | 20 | positive integer; `disconnect_grace_seconds` (30) remains the LOBBY value |
| `closure_sweep_interval_ms` | 250 | positive integer (exists) |
| `participation_wpm_threshold` | 10 | positive integer |
| `HEXTYPE_TEST_CONFIG_OVERRIDES` | none | JSON object of config overrides, read only when `HEXTYPE_INTEGRATION_DB=1` |

`max_race_duration_seconds` and `post_finish_window_seconds` are removed from the active config by task 22.9 (the migration 0004 seed keys stay in `app_config`, ignored).

### Text_Stream (`domain/text_stream.py`, pure)

`build_stream(passages, rng, min_length) -> (passage_ids, text)` shuffles the library, appends unique Passages joined by `" "` until `len(text) >= min_length`, and returns. Because each Passage is at most 300 characters, `min_length <= len(text) <= min_length + 300`. `check_library(passages, min_length)` raises `LibraryTooShort` when the total length with separators is below `min_length`. `Room.start_countdown` calls `build_stream`, stores `passage_ids` on the Match and sets `passage_text` to the stream. The stream goes out once in `match_countdown.passage_text` with `match_duration_seconds`.

### Deadline Rule and Closure

```mermaid
sequenceDiagram
    participant T as Deadline timer (per Match)
    participant Q as Room queue
    participant W as Room worker
    participant S as Sweep (250 ms)
    Note over T: armed at BEGIN_RACING for Start_Time + duration
    T->>Q: MATCH_DEADLINE
    Q->>W: dequeue
    W->>W: close_reason(now) = DEADLINE -> close Match
    Note over S: backstop: reads close_reason, submits CHECK_CLOSURE
    Note over W: keystroke or activation dequeued at/after deadline:<br/>close if RACING, then reject MATCH_CLOSED
```

- The worker evaluates `Match.close_reason(now)` (`DEADLINE`, `ALL_DONE` or none) at the head of every Keystroke, activation, MATCH_DEADLINE and CHECK_CLOSURE handler. `now >= max_duration_deadline` yields `DEADLINE`, which wins over `ALL_DONE`.
- Closure sets every non-DNF Player to Full_Time_Player (result FINISHED), converts each Player disconnected within grace to DNF (snapshotting `dnf_correct_chars`), clears Effects, computes the ranking and the Winner, persists the result as UNPAID through `TimedClosedMatchResult`, and sends `winner_declared` then `match_results`.
- `MatchService.schedule_deadline(room, match)` creates the timer task at RACING and cancels it on closure or Room deletion. Target: closure within 50 ms p95 of the deadline, measured in the load test.

### Scoring, Ranking and Winner (pure, `domain/ranking.py`)

- `correct_chars = resolve_prefix(typed_buffer, text_stream)`; `net_wpm = (correct_chars / 5) / (duration / 60)`. Mistakes, placeholders and Arming_Presses never change `correct_chars`.
- Full-time key (ascending): `(-correct_chars, accuracy_rank, last_progress_time, last_progress_queue_sequence, joined_at)`. Accuracy is compared exactly by cross-multiplication `a.correct * b.total` versus `b.correct * a.total` (a Player with `total = 0` has accuracy 1).
- DNF key: `(-dnf_correct_chars, joined_at)`, placed after all Full_Time_Players.
- Winner: top full-time Player if at least 2 Players were present at Start_Time and `correct_chars > 0`.

### Rewards (`domain/economy.py`)

`meets_wpm_threshold(correct_chars, duration, threshold) := correct_chars * 60 >= threshold * 5 * duration` (integers only). Entitlements: participation (10) for non-DNF present Players meeting the threshold; win (25) for the Winner; accuracy bonus (15) for non-DNF Players with `correct * 100 >= 95 * total` and the threshold. If no Player meets the threshold the set is empty. Reward_Cap and the payment transaction are unchanged.

### Persistence and Statistics

Migrations `0005_timed_matches.sql` (adds `matches.duration_seconds`, `matches.passage_ids text[]`, `match_players.correct_chars`) and `0006_more_passages.sql` (26 Passages in total) are restored with their original filenames and intent; the runner records them by filename, and they are already recorded as applied. The restored SQL must be idempotent (`ADD COLUMN IF NOT EXISTS`, `INSERT ... ON CONFLICT DO NOTHING`) as a second safeguard. `matches.passage_id` holds the first id of `passage_ids` for legacy readers. `stats_repo` returns `correct_chars` only for rows whose `matches.passage_ids` is not null, and best/average WPM use only `result = 'FINISHED'` rows.

### Wire Protocol

| Event | Change |
|---|---|
| `match_countdown` | `passage_text` is the Text_Stream, plus `match_duration_seconds` |
| `match_started` | adds `start_time`, `deadline_time`, `match_duration_seconds` |
| keystroke ack | `{event_id, sequence_number, outcome, buffer_length, tail (last 64 entries), buffer_digest, correct_prefix_len, armed_character, last_consumed_sequence}` |
| rejection | as before; reasons that carried a full buffer carry `buffer_length`, `tail`, `buffer_digest` instead |
| `resync` answer and `reconnected_state` | the only places with the full `typed_buffer` |
| `progress_update` | player entries `{player_id, correct_chars, progress, wpm, accuracy, status}` |
| `winner_declared`, `match_results` | `winner_declared` first; `match_results` has `match_duration_seconds` and rows `{player_id, rank, result, wpm, score, correct_chars, accuracy, coins_granted, coins_capped}`; no `player_finished` |

`buffer_digest` is CRC-32 IEEE (`zlib.crc32`) over one byte per entry (ASCII code, `0x00` for a placeholder), formatted `%08x`.

### Frontend Data Layer

- `realtime/bufferDigest.ts`: `crc32Step(state, byte)` and a prefix-state stack `states[i]` = CRC state after entry `i`. Append pushes one state (O(1)), Backspace pops one (O(1)), the digest is `states[top] ^ 0xFFFFFFFF` formatted `%08x`.
- `realtime/reconciliation.ts`: compare `buffer_length`, the tail and the digest of the predicted buffer as of the acknowledged sequence; any difference yields `resync`; the resync answer replaces the buffer and rebuilds the CRC stack.
- Store: `deadlineTimeMs`, `matchDurationSeconds`, `streamText`, per-player `correctChars`; `layoutStream` produces line windows (about 3 lines around the cursor) so per-keystroke work is constant.

### Test-Only Override

`GameConfig.from_env` reads `HEXTYPE_TEST_CONFIG_OVERRIDES` only when `HEXTYPE_INTEGRATION_DB == "1"`, merges the JSON object through `from_mapping` (so every value is still validated) and logs a warning. Integration tests use it for matches of a few seconds with a small `min_stream_length` and a matching bucket configuration.

### Correctness Properties (timed matches)

### Property 53: The deadline rule is uniform

For any Match with a deadline `D` and any Keystroke or activation dequeued at time `t`, the event is processed under Requirements 15 and 36 if and only if `t < D`; for `t >= D` the Match is closed (if it was RACING) and the event is rejected with MATCH_CLOSED, leaving all state except the closure itself unchanged.

**Validates: Requirements 43.1, 43.5, 43.30**

### Property 54: Text_Stream bounds and uniqueness

For any Passage_Library whose total length reaches `min_stream_length` and any random source, `build_stream` returns a stream with `min_stream_length <= length <= min_stream_length + 300`, whose Passages are unique and joined by single spaces, and a library that is too short is always rejected.

**Validates: Requirements 43.2, 43.3**

### Property 55: Score is never increased by mistakes or placeholders

For any sequence of accepted Keystrokes, Correct_Chars never increases on a Keystroke that appends a Mistake or a Phantom_Placeholder or arms a character, and the score equals `(Correct_Chars / 5) / (duration / 60)`.

**Validates: Requirements 43.8, 43.9**

### Property 56: Ranking is a strict total order

For any set of Full_Time_Players and DNF Players, the ranking assigns distinct ranks, orders Full_Time_Players by the key of Requirement 43 criterion 10, and places every DNF Player below every Full_Time_Player ordered by Correct_Chars at the DNF instant and join time.

**Validates: Requirements 43.10, 43.11**

### Property 57: Winner rule

For any closed Match, a Winner exists if and only if at least 2 Players were present at Start_Time and the top-ranked Full_Time_Player has a score above 0, and the Winner is that Player.

**Validates: Requirements 43.12**

### Property 58: Timed reward entitlements

For any closed Match results, the entitlement set matches Requirement 43 criteria 15 and 16 exactly, using the integer test `correct_chars * 60 >= 10 * 5 * duration`, and is empty when no Player reaches 10 net WPM.

**Validates: Requirements 43.15, 43.16**

### Property 59: Buffer digest equivalence

For any sequence of appends and Backspaces over characters and placeholders, the incremental client digest equals the server digest (CRC-32 IEEE over one byte per entry) computed from the final buffer, and the tail equals the last `min(64, length)` entries.

**Validates: Requirements 43.19, 43.29**

### Property 60: Disconnect at the deadline

For any Match closing at its deadline, every Player disconnected within grace is DNF with a frozen Correct_Chars and every other Active_Player is a Full_Time_Player; with both closure conditions true the recorded reason is DEADLINE.

**Validates: Requirements 43.11, 43.14**

### Property 61: Compact reconciliation converges

For any predicted and authoritative buffer pair, the client detects every difference in length, tail or digest and after the resync answer holds a buffer equal to the authoritative one with the matching CRC stack.

**Validates: Requirements 43.29, 43.20**

Properties 53 to 60 are Hypothesis tests; Property 61 uses fast-check. Properties 54 to 60 are optional tasks (marked `*`); the integration tests of task 22.11 cover the same behaviour with examples and are not optional.

## RED ROOM Frontend

### Concept

A 2D, cinematic horror look: near-black backgrounds with one blood-red accent family, large dark photography on non-gameplay screens, torn paper, brush strokes, rubber stamps and splatters, all drawn procedurally. The rule: atmosphere surrounds the competition and never covers the Passage_Area. During RACING the screen is calm and Monkeytype-like.

### Tokens and Contrast

| Token | Hex | Use |
|---|---|---|
| ink | #0B0909 | page background |
| surface-1 | #141112 | panels, Passage_Area |
| surface-2 | #1C1718 | raised panels |
| surface-3 | #241D1E | cards, inputs |
| bone | #E8E1D9 | primary text, caret |
| ash | #A79F98 | secondary text, untyped passage text |
| blood | #B3121F | large fills, buttons with bone text |
| blood-text | #F2545B | red text, Mistakes |
| maroon | #3A0A10 | gradient depth |
| amber | #E0A040 | last-10-seconds timer, warnings |

Computed WCAG contrast ratios (relative luminance method; verified again by the token test of task 24):

| Foreground | on ink | on surface-1 | on surface-2 | on surface-3 |
|---|---|---|---|---|
| bone #E8E1D9 | 15.3 | 14.5 | 13.7 | 12.8 |
| ash #A79F98 | 7.6 | 7.2 | 6.8 | 6.3 |
| blood-text #F2545B | 5.9 | 5.5 | 5.2 | 4.9 |
| amber #E0A040 | 8.8 | 8.3 | 7.8 | 7.3 |
| bone on blood #B3121F | 5.3 (button label) | | | |
| blood-text on Mistake tint (blood at 28% over surface-1) | 4.7 | | | |
| blood #B3121F as a shape against ink | 2.9, therefore never the only carrier of information | | | |

The user-suggested red text #E5383B reaches 4.69:1 on ink but only 4.4:1 on surface-1 and 3.9:1 on surface-3, so the token is raised to #F2545B. Dark red (blood, maroon) is never used for small text. Surface-2 and surface-3 values are rounded to one decimal in the table; the automated test asserts at least 4.5.

### Typefaces

| Role | Face | Package | Reason |
|---|---|---|---|
| Logo, section titles | Butcherman | `@fontsource/butcherman` | Distressed, dripping butcher lettering that reads as "RED ROOM" at large size. Eater and Nosifer are wider and less legible, Creepster is cartoonish. Used only at 32 px and above |
| Cinematic headlines | Playfair Display | `@fontsource/playfair-display` | High-contrast editorial serif, bold weights hold up on dark photos (Cormorant Garamond is too thin on dark) |
| Interface | Inter | `@fontsource/inter` | Neutral and legible at small sizes |
| Passage, numbers | IBM Plex Mono | `@fontsource/ibm-plex-mono` (installed) | Gameplay text is never decorative; tabular numerals |

All fonts are OFL, self-hosted with only the needed weights and `latin` subsets, `font-display: swap`. `@fontsource/space-grotesk` is removed.

### Motion Library and Rules

Library: **`motion`** (Motion for React, formerly Framer Motion) with Tailwind CSS: it has a declarative React API for presence/page transitions, `useScroll`/`useTransform` for parallax, spring and keyframe animation, and `MotionConfig reducedMotion="user"`. Tailwind handles layout and static styling; Motion handles runtime animation. Compatibility with the installed React 19 is verified at install (task 24.1) by building and running a smoke test; if it fails, the same presets are implemented as CSS/Tailwind keyframes behind the same `motion.ts` interface.

Rules: all presets live in `theme/motion.ts`; `prefers-reduced-motion` removes parallax, fog drift and ink spread and limits transitions to fades of 200 ms or less; no element flashes more than 3 times per second (WCAG 2.3.1); no continuous glitch or flicker; stamps use a single 160 ms scale-and-fade; ink rings spread once per search cycle; fog drift is a 60 s linear translate of a blurred SVG layer outside the Passage_Area.

### SVG Filter Kit (`components/kit/`)

| Component | Purpose |
|---|---|
| `SvgDefs` | One hidden `<svg>` with the shared filters: `torn` (feTurbulence + feDisplacementMap, scale 6), `brush` (turbulence-displaced edge for buttons), `grain` (feTurbulence noise, tiny tile), `ink` (feGaussianBlur + feColorMatrix threshold for ink spread) |
| `BrushButton` | Primary action with a brush-stroke blood fill (`brush` filter), bone label, focus ring in bone |
| `TornPanel`, `TornEdge` | Panels with torn-paper top or bottom edges via `torn` |
| `PhotoCard` | Tilted card (-3 to 3 degrees) with a torn border and a graded photo |
| `Stamp` | Red rubber-stamp text (SURVIVOR, CAPPED, READY, CASE CLOSED) with a roughened edge and a rotation |
| `Grain`, `Vignette` | Fixed overlays, `pointer-events: none`, absent on the Arena Passage_Area |
| `Splatter` | Original SVG blood splatters (three variants) |
| `CinematicHero` | Full-bleed photo with CSS grading (dark overlay, maroon gradient, slow parallax and fog drift) |
| `InkRing` | Spreading ink ring for searching |
| `RedThread` | Polyline "thread" for the WPM trend and the match-found VS slash |

All shapes are original SVG or generated by filters; no stock grunge raster assets.

### Image Pipeline and Credits

*Superseded by Requirement 46: this photograph pipeline is removed entirely (no `public/images`, no `scripts/images`, no photo manifest). See "Power Roster and Original Visual Language (Amendment, Requirements 45-46)" for the Original_Art illustration set that replaces it.*

Photographs come from Pexels or Unsplash (free, no login, no attribution required). Choose about 8 dark, high-contrast images (corridor, doorway, fog, abandoned room, silhouette, forest at night). A script `frontend/scripts/images/prepare.mjs` (sharp, dev-only) downloads from recorded URLs, crops, converts to AVIF and WebP at 1920, 1280 and 640 px widths, applies no baked grading (grading is CSS so it stays tunable), and writes `public/images/`. `frontend/ASSET_CREDITS.md` is rewritten to list each file with source URL, photographer, license name and download date; the Poly Haven entries, `public/assets/models` and `public/assets/textures` are deleted. Files are served locally; a Playwright request log asserts no third-party host is contacted.

### Screens

| Screen | Layout |
|---|---|
| Landing "the house" | `CinematicHero` full-bleed with parallax and fog drift, Playfair headline, one `BrushButton` FIND MATCH, secondary Create room and Join with code, side rail with Coin balance and owned charges from the store |
| Username "guest book" | Torn paper sheet on the hero, one input styled as a signature line, Butcherman title |
| Searching "summoning an opponent" | Dark photo, `InkRing`, server-derived elapsed time in Plex Mono, cancel action |
| Match found | Two `PhotoCard`s YOU and the opponent's Username, `RedThread` slash VS, auto hand-off to the Countdown |
| Lobby | Room_Code on a torn tag, 4 `PhotoCard` slots ("awaiting a soul" when empty), Ready as a `Stamp`, loadout list, Find new match in a matchmade Room |
| Arena | See below |
| Results "case closed" | Winner `PhotoCard` with SURVIVOR `Stamp`, evidence-report table (rank, name, net WPM, accuracy, Correct_Chars, DNF, Coins with CAPPED `Stamp`), duration, rematch / Find new match / return |
| Armory "cursed relics" | Four relic cards, original SVG object per Power, torn price tag, purchase feedback (stamp and balance change) |
| Archive "case files" | Pinned stat tiles, history as file entries, WPM trend as a `RedThread` polyline of FINISHED rows |
| Profile | "Missing person" poster: Username, Inventory, sign-out with a confirmation dialog |

Navigation labels: PLAY (THE HOUSE), ARMORY (RELICS), ARCHIVE (CASE FILES), PROFILE; the Coin balance stays in the header.

### Arena Layout and Power Visuals

```
+--------------------------------------------------------------+
|  [lanes: thin red trails, scaled to leader]       120 -> 0    |
|                                                  (amber < 10s)|
|  +--------------------------------------------------------+  |
|  |  Passage_Area (surface-1, no overlays)                  |  |
|  |  ~3 lines of IBM Plex Mono, bone caret, typed bone,     |  |
|  |  untyped ash, Mistakes blood-text + tint + underline    |  |
|  +--------------------------------------------------------+  |
|   WPM 000   ACC 000%   chars 000        [Alt+1][Alt+2][Alt+3][Alt+4] |
+--------------------------------------------------------------+
```

Grain and vignette are rendered only on the page frame around this panel. In RACING the navigation, side rail and footer are hidden.

| Power | Visual (restrained) |
|---|---|
| Flip Curse | Rotates only the Passage_Area by 180 degrees; lanes, timer and cards stay upright |
| Double Tap Curse | Armed marker under the Armed_Character with the label "press again" |
| Fog of Fear | Blurs the Text_Stream text (radius at least 4 px) and not the caret |
| Phantom Fingers | Placeholder glyph rendered as a Mistake |

Power cards show icon, charges, cooldown and the Alt shortcut; the opponent selector keeps the current behaviour. State cues: amber timer in the last 10 s, a subdued red rim on the card of an active Effect, a bone marker on the leader's lane.

### Accessibility and Performance

- Keyboard focus rings in bone on all controls; every image decorative (`alt=""`) unless it carries information; `aria-live="polite"` for search and match-found state; the timer announces only the last 10 seconds once per second.
- Reduced motion and flash rules as above; minimum viewport 1024 px with layouts checked at 1280x800 and 1024x768.
- Images: `loading="lazy"` and `decoding="async"` below the first viewport, `srcset`/`sizes`, AVIF with WebP fallback, hero at most 300 KB, landing transfer excluding fonts at most 1.5 MB. SVG filters are applied to static shapes only, never to the Passage_Area or per keystroke.
- The Arena does constant DOM work per Keystroke (windowed lines, one caret element).

### Testing

- Unit: token contrast test (every text/surface pair of the table at least 4.5), Passage_Area has no overlay element, reduced-motion presets, kit components render, `ASSET_CREDITS.md` lists every file in `public/images` and nothing else, no `three` import or `src/scene` directory, no third-party URL in the build output.
- Playwright (real browser, already installed): screenshots of every screen at 1280x800 and 1024x768 saved under `frontend/tests/e2e/screenshots/`; an automated check of computed colors for contrast; a flash check (frame sampling of every animated element, at most 3 luminance transitions per second); a launcher script that starts the backend and frontend with a test database and the test configuration override; a full two-player match through the real UI (find match, match found, countdown, typing, deadline, results, rematch). These are not optional.

## Traceability (amendment)

| Req | Design Section(s) |
|---|---|
| 43 | Timed Matches (configuration, Text_Stream, deadline rule, scoring and ranking, rewards, persistence, wire protocol, frontend data layer, test override); Properties 53 to 61; Codebase Repair Note |
| 44 | RED ROOM Frontend (tokens, typefaces, motion, SVG kit, image pipeline, screens, Arena, accessibility, testing) |
| 9, 12, 13, 23, 25, 30, 31, 36 (superseded criteria) | Timed Matches |
| 31, 32 (amended) | RED ROOM Frontend replaces Frontend Art Direction: THE MIDNIGHT FREQUENCY |

# Amendment: Power Roster and Original Visual Language (Requirements 45-46)

This amendment replaces the four-Power engine (FLIP_CURSE, DOUBLE_TAP_CURSE, FOG_OF_FEAR, PHANTOM_FINGERS) in "Power Engine Detail" above with a ten-Power engine, adds a Loadout, and replaces the photograph pipeline in "RED ROOM Frontend" with original SVG art. It does not change the keystroke pipeline S1-S11 shape, the per-Room queue, the Socket.IO transport, timed-match scoring, or the RED ROOM colour tokens and typefaces, all of which stay as designed. It changes `app/config.py`, `app/domain/power_engine.py`, `app/domain/typing_engine.py` (new hooks only, not S1-S7/S10/S11), `app/services/power_service.py` and `economy_service.py`, `app/realtime/handlers_power.py` and `handlers_room.py`, `app/repositories/inventory_repo.py`, a new migration `0007_power_roster.sql`, and the frontend power/shop/lobby/arena components plus the image/copy layer.

## Codebase State at Amendment Time

Tasks 1-34 of the base plan are implemented (frontend tasks 26-29, 31-33 are marked `[-]` in-progress per the task file; task 30 Armory and the backend are complete). The four-Power engine, `POWERS` tuple in `app/config.py`, the `inventory`/`purchases` CHECK constraints of `0001_init.sql`, the photograph pipeline of task 24.5, and `PowerArt.tsx`/`Loadout.tsx` all exist as read from the repository and are the baseline this amendment edits in place. Migrations 0001-0006 are already applied to the user's database (Req 43.24, this amendment's Req 45.42-45.45); the new migration is `0007_power_roster.sql`.

## Power Roster Engine

### Configuration (`app/config.py`)

`POWERS` becomes the 10-tuple `(PHANTOM_FINGERS, SHADOW_FLICKER, SUDDEN_SHIFT, DOUBLE_TAP_CURSE, MIRROR_CURSE, BACKSPACE_BAN, EXORCISM, IRON_WILL, BLOOD_TAX, ADRENALINE_RUSH)`, in the Power Roster order (also the Loadout auto-fill order, Req 45.9). `SELF_POWERS = frozenset({"EXORCISM", "IRON_WILL", "ADRENALINE_RUSH"})`; `OFFENSIVE_POWERS = frozenset(POWERS) - SELF_POWERS`. `POWER_CATEGORY: dict[str, str]` maps each constant to its Power_Category string. `_SPEC` gains `price.<constant>` and `duration.<constant>` for the six new constants at the Power Roster defaults (50/75/100, per-power seconds) and keeps `price.DOUBLE_TAP_CURSE` at 75 / `duration.DOUBLE_TAP_CURSE` at 6 (both changed from the old 50/7, Req 45.3, a user-requested price change). EXORCISM has no `duration.EXORCISM` key; `GameConfig.power_durations` returns `0` for it. `price.FLIP_CURSE`, `price.FOG_OF_FEAR`, `duration.FLIP_CURSE`, `duration.FOG_OF_FEAR` are removed from `_SPEC` (unknown keys in `app_config` after migration 0007 are ignored by `from_mapping`, matching Req 45.3's "ignore" wording, not rejected, because a fresh `app_config` read after the migration will not contain them).

### Effect Model (`app/domain/power_engine.py`)

```python
# domain/power_engine.py (replaces the 4-power module)

PHANTOM_FINGERS, SHADOW_FLICKER, SUDDEN_SHIFT, DOUBLE_TAP_CURSE, MIRROR_CURSE, \
    BACKSPACE_BAN, EXORCISM, IRON_WILL, BLOOD_TAX, ADRENALINE_RUSH = POWERS  # from app.config

@dataclass(frozen=True)
class Effect:
    power: str
    caster_id: str
    target_id: str          # == caster_id for a Self_Power (Req 45.13)
    start: float
    expiry: float            # start + 1e-9 sentinel-free: EXORCISM creates no Effect (Req 45.22)

@dataclass(frozen=True)
class Ward:
    caster_id: str
    start: float
    expiry: float
    consumed: bool = False   # True once it has blocked one activation (Req 45.34)

@dataclass(frozen=True)
class ShiftedPositions:
    target_id: str
    positions: frozenset[int]   # Req 45.17, 45.30

def select_shifted_positions(match_seed: int, target_id: str, cursor: int, text_stream: str) -> frozenset[int]:
    """Deterministic 1-in-3 draw over lowercase letters in [cursor, cursor+60) seeded by
    (match_seed, target_id, cursor) via `random.Random((match_seed, target_id, cursor)).random()`
    read per-position in index order, so the same seed+cursor always yields the same set
    (Req 45.17, 45.31)."""

def validate_activation(..., power_category_is_self: bool, caster_has_active_curse: bool) -> R | None:
    """(a)-(l): adds (e2) NOT_IN_LOADOUT after (e) INVALID_POWER, skips (h) Target checks
    for a Self_Power (Req 45.13), and a new (l) NO_ACTIVE_CURSE for EXORCISM with no
    active Curse on the caster (Req 45.14, 45.22)."""

def apply_ward_block(effects, wards, target_id, power, now) -> tuple[bool, Wards]:
    """If `power in OFFENSIVE_POWERS` and target has an unconsumed active Ward: marks it
    consumed+expired, returns (blocked=True, ...). Self_Powers never check this (Req 45.34)."""
```

Activation order (Req 45.14, replaces the (a)-(k) table of "Power Engine Detail"):

| Step | Check | Rejection Reason |
|---|---|---|
| a-d | unchanged (NOT_MEMBER, WRONG_MATCH/MATCH_CLOSED, DUPLICATE_REQUEST, RATE_LIMITED) | — |
| e | Power is one of the ten Powers | INVALID_POWER |
| e2 | Power is in the Caster's Loadout_Snapshot | NOT_IN_LOADOUT |
| f, g | unchanged (NOT_RACING, CASTER_FINISHED/CASTER_DNF) | — |
| h | **Offensive_Powers only**: Target satisfies Req 16 | INVALID_TARGET / TARGET_UNAVAILABLE |
| i, j | unchanged (COOLDOWN, NO_CHARGE) | — |
| k | **Offensive_Powers and IRON_WILL/ADRENALINE_RUSH**: no existing Effect of same Power on Target/Caster | ALREADY_ACTIVE |
| l | **EXORCISM only**: Caster has at least one active Curse | NO_ACTIVE_CURSE |

On success for an Offensive_Power targeting a Player with an active, unconsumed Ward: `apply_ward_block` intercepts after step (k) — charge deducted, cooldown started, Effect **not** created, Ward consumed, both clients notified (Req 45.34). EXORCISM success calls `end_effects_on_target(effects, caster_id)` filtered to Curses only (keeps Wards and ADRENALINE_RUSH, Req 45.26) and creates no Effect. IRON_WILL/ADRENALINE_RUSH success creates a self-targeted Effect/Ward as today's `activate_power` does, unchanged in shape.

### Per-Power Behaviour

| Power | Mechanism | Hook point |
|---|---|---|
| PHANTOM_FINGERS | Unchanged `apply_phantom_fingers_only`, duration 5s | S9, unchanged |
| SUDDEN_SHIFT | New `ActiveEffectsView.shifted_positions: frozenset[int]`; `expected_char(passage, pos, shifted)` returns `passage[pos].upper()` when `pos in shifted` else `passage[pos]`; every comparison in `apply_normal_typing`, `apply_double_tap_only/plus_phantom`, and `correct_prefix_length`/ranking takes `expected_char` instead of `passage[i]` directly (a 4-line change: pass an `expected(i)` callable instead of indexing `passage`) | S10 comparison function |
| DOUBLE_TAP_CURSE | Unchanged `apply_double_tap_only`/`..._plus_phantom`, now compares against `expected_char`, duration 6s | S8 |
| MIRROR_CURSE | Presentation-only like old FLIP_CURSE; server never branches on it (Property 25) | none (client-only) |
| SHADOW_FLICKER | Presentation-only like old FOG_OF_FEAR; server never branches on it (Property 25) | none (client-only) |
| BACKSPACE_BAN | New S7 guard: `if backspace_ban_active: return KeystrokeOutcome("NO_OP", state)` before the existing Backspace logic — full no-op, sequence still consumed at S3 (Req 45.19) | S7, new guard |
| EXORCISM | No pipeline hook; `power_service.activate` branch only | activation only |
| IRON_WILL | No pipeline hook; Ward checked at activation of other Powers only | activation only |
| ADRENALINE_RUSH | New `apply_adrenaline_correction(key, expected, active) -> str` called at S10 before the character comparison: if `key != expected and (key.lower() == expected.lower() or qwerty_adjacent(key, expected))`, substitutes `expected` for `key` (so the existing correct/incorrect branch sees a match); applied before DT/PF dispatch so Req 45.36 ("before the pairing... and the normal typing rules") holds, and the substitution is also why a corrected keystroke is never a Typo (Req 45.28) | S10, pre-comparison |
| BLOOD_TAX | New `apply_blood_tax_truncation(state, passage) -> PlayerTypingState` called at S11 (after a Keystroke is recorded as a Typo) computing the triple word-start per Req 45.35/45.46 and slicing `typed_buffer`, clearing `armed_character`, invalidating `crc_stack`/`correct_prefix_len` (forces one O(removed) recompute, acceptable since it is already a Typo-triggered path), and recording `removed_count` on the outcome for the ack | S11, post-outcome |

`QWERTY_ADJACENT` (Req Glossary) is a precomputed `dict[str, frozenset[str]]` built once from the three literal row strings and the 0/0.25/0.75-key-width offsets; `qwerty_adjacent(a, b) := b.lower() in QWERTY_ADJACENT.get(a.lower(), frozenset())`, symmetric by construction.

### Match_Seed and Determinism (Req 45.31)

`Room.start_countdown` draws `match_seed = secrets.randbits(64)` alongside `build_stream`, stored only on the in-memory `Match` (never broadcast). `select_shifted_positions` and any other Power randomness key off `(match_seed, target_id, caster_id, power, activation_sequence_number)` so replays with the same seed and the same Keystroke/activation order are byte-identical (Property: new Property 62 below). This satisfies Req 43's existing determinism expectations without adding a new RNG dependency per Effect.

### Loadout (Req 45.6-45.12)

- `players_repo`/`room_service` gains `loadout: list[str]` on the `RoomMember` (persisted nowhere; it is Room-scoped, reset on leave) and a `set_loadout(room, player_id, powers)` validating: `len(powers) <= 4`, no duplicates, every entry in `POWERS`, and `inventory[p] >= 1` for each — else `LOADOUT_INVALID`; LOBBY-only else `NOT_IN_LOBBY` (`handlers_room.py: set_loadout`).
- `Match` gains `loadout_snapshots: dict[player_id, tuple[str, ...]]`, fixed in `Room.start_countdown`: `snapshot = [p for p in member.loadout if inventory[p] >= 1] or list(POWERS)[:4]` (auto-fill, Req 45.9), sent to each Player only in their own `match_countdown`/`match_started` payload (never broadcast to the Room).
- `power_service.activate` checks `power in loadout_snapshots[caster_id]` at step (e2); the Game_Client's `PowerBar`/`useKeyboardShortcuts` binds Alt+1..4 to `loadoutSnapshot[0..3]` (Req 45.11), replacing the current fixed 4-Power binding.

### Migration `0007_power_roster.sql` (Req 45.42-45.45)

Idempotent, one file, runs inside the migration runner's existing per-file transaction (`run_migrations`, `app/repositories/db.py`):

```sql
-- 0007_power_roster.sql: ten-Power roster, charge conversion, config upsert (Req 45).
-- Idempotent: safe to re-run. Must be applied only after the operator is told and the
-- affected rows are backed up (task 35.3).
BEGIN; -- implicit: run_migrations wraps each file in conn.transaction()

-- 1. Convert owned charges 1:1, merging into any existing target row, capped at 99.
INSERT INTO inventory (player_id, power, charges)
SELECT player_id, 'MIRROR_CURSE', LEAST(99, charges)
FROM inventory WHERE power = 'FLIP_CURSE'
ON CONFLICT (player_id, power) DO UPDATE
    SET charges = LEAST(99, inventory.charges + EXCLUDED.charges);
INSERT INTO inventory (player_id, power, charges)
SELECT player_id, 'SHADOW_FLICKER', LEAST(99, charges)
FROM inventory WHERE power = 'FOG_OF_FEAR'
ON CONFLICT (player_id, power) DO UPDATE
    SET charges = LEAST(99, inventory.charges + EXCLUDED.charges);
DELETE FROM inventory WHERE power IN ('FLIP_CURSE', 'FOG_OF_FEAR');

-- 2. Replace the inventory CHECK with the ten-Power roster (Req 45.42).
ALTER TABLE inventory DROP CONSTRAINT IF EXISTS inventory_power_check;
ALTER TABLE inventory ADD CONSTRAINT inventory_power_check CHECK (power IN
    ('PHANTOM_FINGERS','SHADOW_FLICKER','SUDDEN_SHIFT','DOUBLE_TAP_CURSE','MIRROR_CURSE',
     'BACKSPACE_BAN','EXORCISM','IRON_WILL','BLOOD_TAX','ADRENALINE_RUSH'));

-- 3. Purchases CHECK admits the roster plus the two legacy names, so history stays valid (Req 45.43).
ALTER TABLE purchases DROP CONSTRAINT IF EXISTS purchases_power_check;
ALTER TABLE purchases ADD CONSTRAINT purchases_power_check CHECK (power IN
    ('PHANTOM_FINGERS','SHADOW_FLICKER','SUDDEN_SHIFT','DOUBLE_TAP_CURSE','MIRROR_CURSE',
     'BACKSPACE_BAN','EXORCISM','IRON_WILL','BLOOD_TAX','ADRENALINE_RUSH',
     'FLIP_CURSE','FOG_OF_FEAR'));

-- 4. Upsert price.*/duration.* for the roster (explicit price change, Req 45.3/45.42) and
--    delete the old FLIP/FOG keys.
INSERT INTO app_config (key, value) VALUES
    ('price.PHANTOM_FINGERS','50'::jsonb), ('duration.PHANTOM_FINGERS','5'::jsonb),
    ('price.SHADOW_FLICKER','50'::jsonb),  ('duration.SHADOW_FLICKER','6'::jsonb),
    ('price.SUDDEN_SHIFT','50'::jsonb),    ('duration.SUDDEN_SHIFT','7'::jsonb),
    ('price.DOUBLE_TAP_CURSE','75'::jsonb),('duration.DOUBLE_TAP_CURSE','6'::jsonb),
    ('price.MIRROR_CURSE','75'::jsonb),    ('duration.MIRROR_CURSE','5'::jsonb),
    ('price.BACKSPACE_BAN','75'::jsonb),   ('duration.BACKSPACE_BAN','5'::jsonb),
    ('price.EXORCISM','75'::jsonb),
    ('price.IRON_WILL','75'::jsonb),       ('duration.IRON_WILL','8'::jsonb),
    ('price.BLOOD_TAX','100'::jsonb),      ('duration.BLOOD_TAX','6'::jsonb),
    ('price.ADRENALINE_RUSH','100'::jsonb),('duration.ADRENALINE_RUSH','5'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
DELETE FROM app_config WHERE key IN
    ('price.FLIP_CURSE','price.FOG_OF_FEAR','duration.FLIP_CURSE','duration.FOG_OF_FEAR');

COMMIT; -- implicit
```

Backup procedure (task 35.3, Req 45.45): before running, export `SELECT * FROM inventory WHERE power IN ('FLIP_CURSE','FOG_OF_FEAR')`, `SELECT power, count(*), sum(quantity) FROM purchases GROUP BY power`, and `SELECT * FROM app_config WHERE key LIKE 'price.%' OR key LIKE 'duration.%'` to a timestamped file under a git-ignored `backend/.backups/` directory (never logging `DATABASE_URL`); after the migration, re-run the three queries and assert the inventory row counts for the merged Powers equal the pre-migration MIRROR_CURSE/SHADOW_FLICKER-plus-FLIP/FOG sums (capped at 99) and the purchases/app_config row counts are unchanged except for the new/deleted keys.

## Correctness Properties (Power Roster)

### Property 62: Charge conversion preserves total charges up to the cap

For any pre-migration Inventory row of FLIP_CURSE or FOG_OF_FEAR and any existing MIRROR_CURSE or SHADOW_FLICKER row for the same Player, after migration 0007 the Player's MIRROR_CURSE (respectively SHADOW_FLICKER) charge count equals the minimum of 99 and the sum of the two pre-migration counts, and no FLIP_CURSE or FOG_OF_FEAR row remains.

**Validates: Requirements 45.42**

### Property 63: Self_Power activation always targets the Caster

For any activation request for EXORCISM, IRON_WILL or ADRENALINE_RUSH with any submitted target, a successful activation creates an Effect or Ward whose target is the Caster, and Target-unavailability checks never reject it.

**Validates: Requirements 45.13**

### Property 64: Loadout gating is exact

For any Loadout_Snapshot and any Power, an activation of a Power outside the snapshot is rejected with NOT_IN_LOADOUT and deducts no charge, and an activation of a Power inside the snapshot is not rejected for that reason.

**Validates: Requirements 45.10**

### Property 65: Iron Will blocks exactly the first offensive activation

For any sequence of Offensive_Power activations against a Player with an active, unconsumed Ward, the first activation is blocked (charge deducted, no Effect created, Ward ends) and every Offensive_Power activation already active before the Ward and every Self_Power activation is unaffected.

**Validates: Requirements 45.23, 45.34**

### Property 66: Blood Tax truncation never increases the buffer and never goes below zero

For any Typed_Buffer and any Typo while BLOOD_TAX is active, the new Typed_Buffer length is less than or equal to the old length, is at least 0, and equals the position defined by three applications of the word-start rule.

**Validates: Requirements 45.20, 45.35**

### Property 67: Adrenaline Rush correction is exactly case-mismatch-or-adjacent

For any Expected_Character and any pressed character, ADRENALINE_RUSH records the Expected_Character and counts the Keystroke as correct exactly when the pressed character differs from the Expected_Character and is either a case-insensitive match or QWERTY_Adjacent to it, and leaves every other mismatch unchanged.

**Validates: Requirements 45.21, 45.36**

### Property 68: Sudden Shift expectation is a pure function of the seed and position

For any Match_Seed, target, cursor position at activation and Text_Stream, the set of Shifted_Positions is deterministic (re-selecting with the same inputs yields the same set), lies within [cursor, cursor+60), and contains only positions whose Text_Stream character is a lowercase letter.

**Validates: Requirements 45.17, 45.31**

### Property 69: Exorcism clears Curses only

For any Player with any combination of active Curses, a Ward and an ADRENALINE_RUSH Effect, activating EXORCISM removes every Curse and leaves the Ward and the ADRENALINE_RUSH Effect running to their original expiry.

**Validates: Requirements 45.22, 45.26**

## Original Visual Language

### Illustration Set (`frontend/src/illustrations/`, replaces `theme/images.ts` + `public/images`)

One `.tsx` React component per illustration (inline SVG, no raster), named by subject rather than by the old photo names: `EmblemMark`, `Wordmark`, `HouseDoor`, `HallwayScene`, `FogDrift` (SVG filter, not a photo), `ForestScene`, `RoomScene`, `SilhouetteFigure`, `DollFigure`. Each accepts `className`/`width`/`height` and is drawn in the RED ROOM palette tokens only (ink/surface/bone/ash/blood/maroon/amber), so no new colour tokens are introduced. `kit/PhotoCard.tsx` is renamed `kit/IllustrationCard.tsx` taking an `illustration: IllustrationName` prop in place of `image: ImageName`; `CinematicHero` takes the same prop and drops the `<picture>`/`srcset` markup for a single inline SVG with the existing CSS grading overlay (dark + maroon gradient) unchanged. `theme/images.ts` and `scripts/images/prepare.mjs` are deleted; `frontend/ASSET_CREDITS.md` is rewritten to list only the four self-hosted `@fontsource` packages and a one-line statement that all illustrations are original work (Req 46.12).

### Emblem, Wordmark and Ribbon (Req 46.4, 46.6)

- `EmblemMark`: a circular/sigil mark (thin bone stroke on blood, or blood stroke on ink) used in `NavBar`, as `favicon.svg`, and above the fold on the landing page.
- `Wordmark`: "HEYTYPE" as SVG path letterforms (not a Butcherman `<span>`) with the same dripping-ink silhouette treatment Butcherman gave the old logo at 32px+ sizes, usable where the design previously set the Butcherman heading at logo scale; Butcherman remains for other section titles per Req 44.5/46.1.
- `RibbonStrip` (`components/kit/RibbonStrip.tsx`): a static SVG of two spools joined by a stitched line, positioned absolutely around (not over) the Arena's Passage_Area container with an 8px+ margin via a wrapping `div` that reserves the gap in its own padding, so the component cannot visually intrude regardless of content length (Req 46.6).

### Ink-Bleed Reveal (Req 46.7-46.8)

`hooks/useInkBleedReveal.ts` + a `motion`/CSS-keyframe preset `inkBleed` in `theme/motion.ts`: an SVG `feTurbulence`+`feDisplacementMap`+`feColorMatrix` (threshold ramping 0→1 over ≤600ms) clip-path reveal applied once per mount via `useRef`-guarded `useEffect` (never on re-render) to heading/stamp elements outside the Arena; reduced-motion swaps it for a ≤200ms opacity fade (reusing the existing `useReducedMotion` hook and the 200ms fade budget already used by other motion presets). Explicitly not wired to `TypingArenaPage`, the Passage_Area, the Typed_Buffer, the timer, or the WPM display (Req 46.8).

### Copy Module and Blocklist (Req 46.9)

`frontend/src/copy/` centralizes every user-facing string (headings, button labels, empty states, error copy — supersedes the ad hoc strings currently inline in `LandingPage.tsx`, `UsernameEntryPage.tsx`, etc., and consolidates with the existing `errorCopy.ts`). `frontend/src/copy/blocklist.json` lists phrases from Requirement 44 (e.g. the exact headings "the house", "summoning an opponent", "case closed", "cursed relics", "case files", "missing person" — kept as internal screen *identifiers* in code/comments but not as literal displayed copy) and any phrase the Product_Team names as echoing a reference site. A Vitest check (`copy.blocklist.test.ts`) imports every string export from `copy/` and asserts none case-insensitively contains a blocklist entry.

### Updated Component List

| Component | Change |
|---|---|
| `components/kit/PhotoCard.tsx` → `IllustrationCard.tsx` | photo → inline SVG illustration |
| `components/kit/CinematicHero.tsx` | `<picture>` → inline SVG + existing CSS grading |
| `components/kit/RibbonStrip.tsx` (new) | Passage_Area surround motif |
| `components/powers/PowerArt.tsx` | 4 icons → 10 Original_Art illustrations, one per Power constant |
| `components/lobby/Loadout.tsx` | read-only inventory list → up to-4 picker calling `set_loadout`, drag/click-to-order |
| `components/powers/PowerBar.tsx`, `TargetSelector.tsx` | reads `loadoutSnapshot` instead of the fixed `POWERS` tuple; `TargetSelector` is skipped entirely for Self_Powers (Req 45.13) |
| `components/powers/EffectOverlay.tsx`, `EffectStateCue.tsx`, `PowerCue.tsx` | Flip/Fog visuals → Mirror (`scaleX(-1)`)/Shadow Flicker (radial mask) visuals; add Sudden Shift (uppercase render), Backspace Ban, Ward/blocked, Blood Tax removal, Adrenaline cues (Req 45.16-45.23, 45.39) |
| `types/domain.ts` | `POWERS` 4→10 tuple; `ActivatePowerPayload.target_player_id` optional for Self_Powers; new ack field `removed_count` (Blood Tax); new rejection reasons |
| `theme/images.ts`, `scripts/images/prepare.mjs` | deleted |
| `frontend/ASSET_CREDITS.md` | rewritten: fonts only |

## Traceability (Power Roster amendment)

| Req | Design Section(s) |
|---|---|
| 45 | Power Roster Engine (configuration, Effect model, per-power behaviour, Match_Seed, Loadout, migration 0007); Properties 62 to 69 |
| 46 | Original Visual Language (illustration set, emblem/wordmark/ribbon, ink-bleed reveal, copy module and blocklist, updated component list) |
| 15 (criteria 2e, 7, 9, superseded) | Power Roster Engine |
| 18, 20 (fully superseded) | Power Roster Engine, Per-Power Behaviour table |
| 22 (criteria 4, 5, Interaction Matrix, superseded in part) | Power Roster Engine |
| 44 (criteria 9, 17-19, 21-23, 27, superseded in part) | Original Visual Language |
