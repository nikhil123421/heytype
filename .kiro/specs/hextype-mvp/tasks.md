# Implementation Plan: HEYTYPE (hextype-mvp)

## Overview

Implementation follows the approved design: a single-process FastAPI + python-socketio backend with pure domain engines (typing, power, economy, rate limit, ranking) kept free of I/O, thin Socket.IO/HTTP adapters, a per-Room asyncio queue and worker, asyncpg repositories with explicit transactions against Supabase Postgres (RLS enabled, no anon/authenticated policies), and a React + TypeScript + Tailwind + Zustand + socket.io-client frontend. Backend language is Python (Hypothesis for property tests, pytest). Frontend language is TypeScript (Vitest, fast-check, React Testing Library). There is no Node backend, Redis, or microservice.

Work proceeds bottom-up: setup, schema, auth and rate limiting, pure engines, domain state machines, economy, services, transport, HTTP, frontend, then integration and load tests. Each step is wired into the previous ones.

## Tasks

- [x] 1. Backend project setup and configuration
  - [x] 1.1 Scaffold backend project structure
    - Create `backend/` with `pyproject.toml` (fastapi, python-socketio, uvicorn, asyncpg, pydantic-settings, pytest, pytest-asyncio, hypothesis), the package layout from the design (`app/api`, `realtime`, `domain`, `services`, `repositories`, `schemas`, `migrations`, `tests/unit|integration|load`), and a minimal `main.py`
    - Implement `domain/errors.py` (Rejection_Reason and Activation_Rejection_Reason enums, exceptions) and `domain/ids.py` (Room_Code alphabet excluding 0,O,1,I,L, 6-char generation, 256-bit token helpers wrapping `secrets`)
    - _Requirements: 1.7, 3.1, 33.8, 36.11, 15.2_

  - [x] 1.2 Implement configuration loading and logging redaction
    - `config.py`: pydantic `Settings` (env: DATABASE_URL, CORS_ORIGINS, TRUSTED_FORWARDED_HEADER, token hash key) and `GameConfig` (Price_Table, Reward_Table, durations, cooldown, grace, Max_Race_Duration, Post_Finish_Window, bucket rate/capacity, Event_Budget, operation limits, caps, reprocessing interval, Fog radius) with default values from the requirements
    - Eager validation in FastAPI lifespan: refuse to start on missing keys or invalid values, logging the key name only
    - `logging_setup.py`: redaction filter for tokens, token hashes, and connection strings
    - _Requirements: 27.1, 27.2, 27.3, 34.8, 34.9, 38.5_

  - [ ]* 1.3 Write unit tests for config validation and log redaction
    - Cover non-positive integers, out-of-range percentages, missing DATABASE_URL, default values, and secret redaction in logs and error responses
    - _Requirements: 27.3, 34.8, 34.9_

- [x] 2. Database schema, migrations and access layer
  - [x] 2.1 Write the initial schema migration
    - `migrations/0001_init.sql`: players, inventory, transaction_ledger, purchases, matches, match_players, passages, app_config with all CHECK, UNIQUE, and index definitions from the design
    - Enable RLS on every table with no policies for anon/authenticated
    - _Requirements: 2.4, 2.5, 34.3, 34.4, 34.7, 26.4, 28.2_

  - [x] 2.2 Write seed migration
    - `migrations/0002_seed.sql`: at least 20 hand-curated Passages (150-300 printable ASCII chars, single spaces) and default `app_config` rows (Price_Table 50 each, Reward_Table defaults)
    - _Requirements: 8.1, 25.8, 27.2_

  - [x] 2.3 Implement DB pool and migration runner
    - `repositories/db.py`: asyncpg pool (session-mode/direct connection), transaction helper with bounded retry on transient errors, `schema_migrations` tracking runner
    - `/ready` connectivity check helper with 2 s timeout
    - _Requirements: 34.1, 34.6, 26.10, 38.3, 38.4_

  - [ ]* 2.4 Write integration tests for schema constraints and RLS
    - Negative balance/inventory rejected, duplicate ledger reference_key rejected, duplicate (player, purchase_id) rejected, anon-role access denied on every table
    - _Requirements: 2.4, 26.4, 34.3, 34.4, 34.7_

- [x] 3. Authentication and rate-limit primitives
  - [x] 3.1 Implement pure rate limiters
    - `domain/rate_limit.py`: `TokenBucketState`, `refill`, `try_consume`, `FixedWindowCounterState`, `try_increment`, all taking explicit `now`
    - _Requirements: 37.1, 37.2, 37.3, 37.5, 40.1, 40.4, 40.5, 40.6, 40.7_

  - [ ]* 3.2 Write property test for token bucket
    - **Property 40: Token bucket accepts exactly up to capacity and refills correctly**
    - **Validates: Requirements 37.1, 37.2, 37.3, 37.4, 37.5, 24.6**

  - [ ]* 3.3 Write property test for fixed-window counters
    - **Property 41: Fixed-window counters enforce every per-identity operation limit**
    - **Validates: Requirements 35.6, 40.1, 40.2, 40.3, 40.4, 40.5, 40.6, 40.7, 4.7, 28.13, 38.7**

  - [x] 3.4 Implement auth service and players repository
    - `auth_service.py`: 256-bit token generation, HMAC-SHA256 hashing, constant-time verify, registration (Username rules, case-insensitive uniqueness, re-registration with token)
    - `players_repo.py` and `ledger_repo.py`: atomic player creation with `starting_balance:<player_id>` ledger credit; lookup by token hash; token returned once only
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 2.5_

  - [ ]* 3.5 Write property tests for registration
    - **Property 1: Registration creates a reconcilable starting balance**
    - **Property 2: Invalid usernames are always rejected**
    - **Property 3: Username uniqueness is case-insensitive unless proven by token**
    - **Validates: Requirements 1.1, 2.5, 1.2, 1.3**

  - [ ]* 3.6 Write property test for token identity round-trip
    - **Property 4: Token-based identity round-trip**
    - **Validates: Requirements 1.4, 1.5**

  - [x] 3.7 Implement HTTP auth dependency and registration/session routes
    - `deps.py` `require_player` (Bearer token, 401 on failure, invalid-token counter per Network_Address with trusted forwarded header handling)
    - `api/registration.py` (`POST /api/register`, registration rate limit, 429) and `api/session.py` (`GET /api/me`); define uniform `{error_code, message}` error model
    - _Requirements: 1.1, 1.3, 1.5, 35.1, 35.4, 35.6, 35.7, 38.8_

  - [ ]* 3.8 Write property test for authentication gating
    - **Property 44: Authentication gates every protected surface**
    - **Validates: Requirements 35.1, 35.2, 35.3, 35.7, 38.8**

- [x] 4. Pure typing engine and keystroke pipeline
  - [x] 4.1 Implement typing engine core
    - `domain/typing_engine.py`: `TypedEntry`, `PlayerTypingState`, normal typing append rules (case/space/punctuation significant), buffer-full NO_OP, Backspace (single entry, clears Armed_Character), Correct_Prefix, Progress, Peak_Progress, WPM (0 before 1 s), Accuracy (Counted_Keystrokes only), `is_finished` (exact equality, no placeholder)
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.7, 11.1, 11.2, 11.3, 11.4, 11.5, 11.8, 12.1, 12.4, 12.5, 12.6, 12.9, 12.10, 13.1, 13.3_

  - [ ]* 4.2 Write property test for typing append rules
    - **Property 17: Typed_Buffer never exceeds the Passage length and append rules are exact**
    - **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.7**

  - [ ]* 4.3 Write property test for Backspace
    - **Property 18: Backspace is a single-entry, Correct-Prefix-consistent removal**
    - **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5, 11.8**

  - [ ]* 4.4 Write property test for accuracy and WPM
    - **Property 19: Accuracy and WPM are computed only from Counted_Keystrokes and the Correct_Prefix**
    - **Validates: Requirements 12.1, 12.4, 12.5, 12.6, 12.9, 12.10, 21.3, 36.13, 37.6**

  - [ ]* 4.5 Write property test for Finish rule
    - **Property 21: Finish is exactly buffer-equals-passage**
    - **Validates: Requirements 13.1, 13.2, 13.3**

  - [x] 4.6 Implement keystroke pipeline steps S1-S5 and S11
    - `process_keystroke` with match/status views: S1 membership, S2 precedence (WRONG_MATCH, MATCH_CLOSED, NOT_RACING, PLAYER_FINISHED, PLAYER_DNF), S3 duplicate/stale/gap with sequence consumption rules, S4 key validity, S5 token-bucket, S11 Finish detection and ack/rejection construction (outcome record retained per Event_Id, buffer included where required)
    - Pydantic Keystroke payload model that ignores client-asserted progress/WPM/accuracy/finish/timestamp fields
    - _Requirements: 9.13, 9.14, 10.8, 10.9, 12.7, 12.8, 14.5, 14.6, 14.7, 14.8, 14.9, 36.1, 36.2, 36.3, 36.4, 36.5, 36.6, 36.7, 36.8, 36.9, 36.10, 36.11, 36.12, 36.17, 36.18, 36.19, 37.7_

  - [ ]* 4.7 Write property test for rejection precedence
    - **Property 22: Rejection precedence and no-mutation on early-step failure**
    - **Validates: Requirements 9.13, 9.14, 10.8, 10.9, 14.5, 14.6, 14.7, 14.8, 36.2, 36.9**

  - [ ]* 4.8 Write property test for sequence consumption
    - **Property 23: Sequence numbers are consumed exactly when a Keystroke passes S3**
    - **Validates: Requirements 36.3, 36.4, 36.5, 36.6, 36.7, 36.8, 36.18, 37.7, 40.2**

  - [ ]* 4.9 Write property test for ignoring client-asserted fields
    - **Property 20: Server ignores client-asserted outcome fields**
    - **Validates: Requirements 12.7, 12.8, 33.1**

- [x] 5. Pure power engine
  - [x] 5.1 Implement effect model and activation validation
    - `domain/power_engine.py`: `Effect`, `effect_active` (`start <= now < expiry`), `validate_activation` with exact (a)-(k) precedence, targeting rules, caster identity from channel, ALREADY_ACTIVE, no mutation on failure
    - _Requirements: 15.2, 15.3, 15.6, 15.7, 16.1, 16.2, 16.3, 16.6, 16.7, 16.8, 16.9, 16.11, 17.2, 17.3, 17.4, 17.6, 17.8, 17.10, 17.11_

  - [x] 5.2 Implement input-affecting Powers and pipeline steps S6-S10
    - `apply_double_tap_only`, `apply_phantom_fingers_only`, `apply_double_tap_plus_phantom` (including Armed_Character transitions on Effect start/expiry and Backspace) and integrate S6 lazy expiry, S7 Backspace, S8, S9, S10 into `process_keystroke` so exactly four code paths exist (normal, DT, PF, DT+PF); FLIP and FOG never consulted
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 19.8, 19.9, 19.10, 19.11, 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7, 21.9, 21.10, 22.1, 22.2, 22.5, 22.6, 22.7, 22.8, 22.9, 22.10, 22.11, 22.12, 22.13, 22.14, 22.15_

  - [ ]* 5.3 Write property test for Double Tap
    - **Property 24: Double Tap (alone) pairing is deterministic and never mis-appends**
    - **Validates: Requirements 19.1, 19.2, 19.3, 19.4, 19.5, 19.9, 19.10, 19.11**

  - [ ]* 5.4 Write property test for Phantom Fingers
    - **Property 25: Phantom Fingers (alone) always substitutes a placeholder and never aids progress**
    - **Validates: Requirements 21.1, 21.2, 21.3, 21.4, 21.6, 21.9**

  - [ ]* 5.5 Write property test for combined Double Tap and Phantom Fingers
    - **Property 26: Double Tap + Phantom Fingers combined pairing never reveals or counts a key**
    - **Validates: Requirements 22.6, 22.7, 22.8, 22.9, 22.12, 22.13, 22.14, 21.10**

  - [ ]* 5.6 Write property test for presentation-only Powers
    - **Property 27: Flip Curse and Fog of Fear are input-neutral**
    - **Validates: Requirements 18.2, 20.2, 22.5**

  - [ ]* 5.7 Write property test for effect clock purity
    - **Property 28: Effect activity is a pure, independent function of the monotonic clock**
    - **Validates: Requirements 17.2, 17.4, 17.6, 17.8, 17.10, 17.11, 22.2, 22.3, 22.15, 22.16**

  - [ ]* 5.8 Write property test for activation validation order
    - **Property 29: Activation validation follows the exact (a)-(k) precedence and is side-effect-free on failure**
    - **Validates: Requirements 15.2, 15.3, 16.1, 16.2, 16.3, 16.6, 16.7, 16.8, 16.9, 16.11, 17.3**

  - [ ]* 5.9 Write unit tests for the 11-row interaction matrix
    - One test per matrix row verifying processing path and accuracy counting
    - _Requirements: 22.18_

- [x] 6. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Ranking and room/match domain logic
  - [x] 7.1 Implement ranking
    - `domain/ranking.py`: Finish_Order_Key ordering (elapsed monotonic, then Room_Queue_Sequence), DNF ranking by Progress desc then earlier join time
    - _Requirements: 9.4, 9.10, 9.11_

  - [ ]* 7.2 Write property test for finish ordering
    - **Property 39: Finish ordering is a strict total order**
    - **Validates: Requirements 9.4, 9.10**

  - [x] 7.3 Implement Room and Match domain models
    - `domain/room.py` and `domain/match.py`: Room/Member/Match/MatchPlayerState dataclasses, legal-transition tables for Room_State and Match_State, membership caps and join gating, single-room-per-player, Ready rules, countdown start and cancel, Current_Match pointer and closed Match_Id set, Host succession, DNF on leave, passage selection excluding previous, Winner determination (including lone-finisher rule), closure conditions
    - _Requirements: 3.1, 3.2, 3.3, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 5.2, 5.3, 5.4, 5.5, 6.1, 6.2, 6.3, 6.4, 7.1, 7.3, 7.5, 7.7, 8.2, 9.2, 9.3, 9.5, 9.7, 9.8, 9.9, 9.12_

  - [ ]* 7.4 Write property test for room codes
    - **Property 5: Room codes are well-formed and unique among active rooms**
    - **Validates: Requirements 3.1**

  - [ ]* 7.5 Write property test for single-room membership
    - **Property 6: A Player may belong to at most one Room**
    - **Validates: Requirements 3.2, 3.3, 4.6**

  - [ ]* 7.6 Write property test for join gating
    - **Property 7: Join acceptance is exactly gated by room state and capacity**
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5**

  - [ ]* 7.7 Write property test for Ready scoping
    - **Property 8: Ready-flag mutation is scoped to the acting player only**
    - **Validates: Requirements 5.2, 5.3, 5.4**

  - [ ]* 7.8 Write property test for lobby power and shop rules
    - **Property 9: Lobby rejects activation and accepts shop operations**
    - **Validates: Requirements 5.5, 16.8**

  - [ ]* 7.9 Write property test for host succession
    - **Property 10: Host succession selects the earliest remaining joiner**
    - **Validates: Requirements 6.2, 6.3**

  - [ ]* 7.10 Write property test for leaving during RACING
    - **Property 11: Leaving during RACING marks DNF without halting the match**
    - **Validates: Requirements 6.4**

  - [ ]* 7.11 Write property test for countdown start
    - **Property 12: Countdown start is gated purely by membership and readiness**
    - **Validates: Requirements 7.1, 7.3**

  - [ ]* 7.12 Write property test for countdown cancellation
    - **Property 13: Countdown cancellation is immediate and total**
    - **Validates: Requirements 7.5, 23.8, 24.3**

  - [ ]* 7.13 Write property test for legal state transitions
    - **Property 14: State transitions are restricted to the legal transition sets**
    - **Validates: Requirements 7.7**

  - [ ]* 7.14 Write property test for passage selection
    - **Property 16: Passage selection never immediately repeats**
    - **Validates: Requirements 8.2**

- [x] 8. Economy engine, repositories and transactions
  - [x] 8.1 Implement pure economy engine
    - `domain/economy.py`: `compute_entitlements` (no rewards if nobody finished, participation via unrounded Peak_Progress threshold, win only for declared Winner, accuracy bonus only for Finished with Winner, lone finisher participation only), `apply_reward_cap`, price lookups
    - _Requirements: 9.8, 9.9, 25.1, 25.2, 25.3, 25.4, 25.5, 25.6, 25.7, 25.8, 25.10, 26.7_

  - [ ]* 8.2 Write property test for reward entitlements
    - **Property 37: Reward entitlement computation matches the finisher/winner/accuracy rules exactly**
    - **Validates: Requirements 9.2, 9.3, 9.8, 9.9, 25.1, 25.2, 25.3, 25.4, 25.5, 25.6, 25.7, 30.7**

  - [x] 8.3 Implement repositories and purchase transaction
    - `inventory_repo.py`, `purchases_repo.py`, `matches_repo.py`, `stats_repo.py`, and purchase transaction in the players/ledger repos: row lock on player, idempotent replay, conflict detection, balance/quantity/cap validation, ledger debit key `purchase:<player_id>:<purchase_id>`, Purchase_Id consumed only by success, 3-retry on transient failure
    - _Requirements: 2.2, 2.3, 28.2, 28.3, 28.4, 28.5, 28.6, 28.7, 28.8, 28.9, 28.10, 29.1, 29.3_

  - [x] 8.4 Implement reward payment transaction and match persistence
    - Persist closed Match + match_players as UNPAID, then single transaction: lock match payment row, lock players in ascending id order, reward order participation/win/accuracy bonus, rolling-60-minute cap under row lock, `ON CONFLICT (reference_key) DO NOTHING`, capped flag, never top up, stats update, set PAID; PAID short-circuit; 3 retries leaving UNPAID
    - _Requirements: 2.5, 9.12, 25.9, 26.1, 26.2, 26.3, 26.4, 26.5, 26.6, 26.7, 26.8, 26.9, 26.10, 26.11, 30.3, 30.5, 30.7_

  - [ ]* 8.5 Write property test for purchase validity
    - **Property 33: Purchase validity is exactly gated by balance, catalog membership, quantity, and inventory cap**
    - **Validates: Requirements 28.2, 28.4, 28.5, 28.6, 28.12**

  - [ ]* 8.6 Write property test for purchase idempotency
    - **Property 34: Purchase_Id replay is idempotent and conflicting reuse is rejected without charge**
    - **Validates: Requirements 28.7, 28.8, 28.9**

  - [ ]* 8.7 Write property test for concurrent purchases
    - **Property 35: Coin balance never goes negative under concurrent purchases**
    - **Validates: Requirements 2.4, 28.10**

  - [ ]* 8.8 Write property test for ledger reconciliation
    - **Property 36: Ledger reconciliation always holds**
    - **Validates: Requirements 2.5**

  - [ ]* 8.9 Write property test for reward payment
    - **Property 38: Reward payment is idempotent, capped, and ordered**
    - **Validates: Requirements 26.3, 26.6, 26.7, 26.8, 26.9, 25.9, 25.10, 39.4, 39.5, 39.6**

  - [x] 8.10 Implement economy service
    - `economy_service.py`: purchase orchestration (reject while player in COUNTDOWN/RACING, quantity and Purchase_Id format validation, purchase rate limit), reward processing orchestration with in-memory retry of unpersisted results
    - _Requirements: 25.10, 26.1, 26.2, 28.1, 28.11, 28.12, 28.13, 39.8_

- [x] 9. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Services: per-Room queue, power, room orchestration, background jobs
  - [x] 10.1 Implement match service with per-Room queue and worker
    - `match_service.py`: Room-owned `asyncio.Queue` and worker task, `RoomEvent` with future, Room_Queue_Sequence assigned at dequeue, monotonic clock for ordering, keystroke handling via the pure engine, Finish recording, Winner declaration, Match closure
    - _Requirements: 9.1, 9.4, 9.11, 33.2, 33.6, 36.1_

  - [ ]* 10.2 Write property test for per-Room ordering
    - **Property 43: Per-Room event ordering is deterministic**
    - **Validates: Requirements 33.6**

  - [x] 10.3 Implement power service
    - `power_service.py`: run `validate_activation` inside the room worker, deduct charge in DB before broadcast, create Effect with Game_Server_Clock timestamps, per-Caster cooldown (only successful activations), Activation_Request_Id replay returning original outcome, activation rate limit, Effect removal on Target Finish/DNF/Match end, Effects persisting through disconnects
    - _Requirements: 15.1, 15.2, 15.4, 15.5, 15.6, 15.8, 15.10, 15.11, 17.1, 17.5, 17.9, 29.2, 40.7_

  - [ ]* 10.4 Write property test for cooldown
    - **Property 31: Power_Cooldown is enforced per Caster across all Powers and only successful activations start it**
    - **Validates: Requirements 15.6**

  - [ ]* 10.5 Write property test for activation replay
    - **Property 32: Activation_Request_Id replay is idempotent**
    - **Validates: Requirements 15.10, 15.11, 29.1, 29.2**

  - [x] 10.6 Implement room service
    - `room_service.py`: create/join/leave/toggle ready/request rematch, countdown scheduling and cancellation, Match creation with fresh Match_Id, sequence and bucket reset at RACING, 30 s results-timeout return to LOBBY, Room registry, join rate limits (per Player and Network_Address)
    - _Requirements: 3.1, 3.2, 3.3, 4.1, 4.7, 5.2, 6.1, 6.5, 7.1, 7.3, 7.4, 7.5, 7.6, 40.4_

  - [x] 10.7 Implement broadcast view builders
    - `realtime/broadcast.py`: per-recipient scoped views excluding other Players' Typed_Buffers, tokens and hashes; throttled progress updates (at most every 100 ms)
    - _Requirements: 12.3, 33.4, 5.1_

  - [ ]* 10.8 Write property test for broadcast redaction
    - **Property 42: Broadcast views never leak forbidden fields**
    - **Validates: Requirements 33.4**

  - [x] 10.9 Implement background jobs
    - `background_jobs.py`: Max_Race_Duration and Post_Finish_Window closure timers, Disconnect_Grace_Period timers (LOBBY removal, RACING DNF, grace cancelled at closure), heartbeat-based drop detection, global idle-room cleanup sweep (10 min), effect-expiry sweep broadcasting `effect_expired`, startup and 60 s unpaid-match reprocessing with single-pass lock and logging
    - _Requirements: 3.4, 9.5, 9.6, 9.7, 17.1, 23.1, 23.4, 23.5, 23.6, 23.9, 39.1, 39.4, 39.5, 39.7, 39.9_

- [x] 11. Socket.IO transport layer
  - [x] 11.1 Implement Socket.IO server, handshake auth and event budget
    - `realtime/server.py` and `realtime/auth.py`: AsyncServer mounted as ASGI app, handshake token auth (token never in URL), origin allow-list, sid-to-Player binding, second-connection rebinding that closes the older channel, per-connection Event_Budget (drop excess, one error per interval, disconnect after 5 consecutive over-budget seconds), pydantic payload validation
    - _Requirements: 23.7, 33.3, 35.2, 35.3, 35.4, 35.5, 40.1, 40.2, 40.3_

  - [x] 11.2 Implement room handlers
    - `handlers_room.py`: `create_room`, `join_room`, `leave_room`, `toggle_ready`, `request_rematch`, and `room_state`, `match_countdown`, `countdown_cancelled`, `match_started`, `room_returned_to_lobby` broadcasts
    - _Requirements: 3.1, 3.3, 4.1, 4.2, 4.3, 4.4, 5.2, 6.1, 6.5, 7.1, 7.3, 7.5_

  - [x] 11.3 Implement match handlers
    - `handlers_match.py`: `keystroke` (enqueue to room worker and await ack/rejection), `resync` (1/s limit), `progress_update`, `player_finished`, `winner_declared`, `match_results`
    - _Requirements: 9.1, 9.2, 9.7, 12.3, 36.10, 36.11, 36.12, 36.16, 40.5_

  - [x] 11.4 Implement power handlers
    - `handlers_power.py`: `activate_power`, `effect_started`, `effect_expired`; Caster always taken from the bound channel
    - _Requirements: 15.1, 15.4, 16.10, 17.1, 40.7_

  - [x] 11.5 Implement shop handler
    - `handlers_shop.py`: `purchase` over Socket.IO delegating to the economy service (HTTP remains canonical)
    - _Requirements: 28.2, 28.11, 28.13_

  - [x] 11.6 Implement disconnect, reconnect and restart behavior
    - Disconnect marking and notifications, grace timers, reconnect rebinding with full state (buffer with placeholders marked, last Consumed_Sequence_Number, Armed_Character, Effects with remaining duration, token-bucket state preserved), LOBBY state after countdown cancellation, results replay, removal message after grace, `room_lost` with balance and inventory after restart
    - _Requirements: 7.5, 17.6, 17.7, 23.1, 23.2, 23.3, 23.8, 24.1, 24.2, 24.3, 24.4, 24.5, 24.6, 24.7, 24.8, 39.2, 39.3_

  - [ ]* 11.7 Write property test for caster identity
    - **Property 30: Caster identity is always taken from the authenticated channel**
    - **Validates: Requirements 16.10**

  - [ ]* 11.8 Write property test for unknown and closed match references
    - **Property 45: Unknown or malformed Match references never mutate state**
    - **Validates: Requirements 9.12, 14.8, 16.11, 33.3**

- [x] 12. HTTP API and operational endpoints
  - [x] 12.1 Implement shop, inventory and purchase routes
    - `api/shop.py`: `GET /api/shop`, `GET /api/inventory`, `POST /api/purchases` with documented status codes (400, 401, 402, 409, 423, 429)
    - _Requirements: 27.4, 27.5, 28.1, 28.2, 28.3, 28.12, 29.3, 40.6_

  - [x] 12.2 Implement statistics routes
    - `api/stats.py`: `GET /api/stats` (matches played, wins, win rate, best/average WPM, average accuracy, total coins) and `GET /api/matches?limit=20`; DNF WPM exclusion rule
    - _Requirements: 30.1, 30.2, 30.5, 30.6, 30.7_

  - [x] 12.3 Implement operational endpoints and final app wiring
    - `api/health.py`: unauthenticated `GET /health` and `GET /ready` with fixed bodies, 405 for other methods, 60/60 s per-address limit; wire routers, CORS, Socket.IO ASGI mount, lifespan startup (config validation, pool, migrations check, background jobs, unpaid reprocessing) in `main.py`; structured transition/purchase/reward logging
    - _Requirements: 33.7, 34.5, 35.5, 38.1, 38.2, 38.3, 38.4, 38.5, 38.6, 38.7, 39.1, 39.4_

  - [ ]* 12.4 Write unit tests for HTTP routes
    - Operational endpoint bodies, 405/429/503 behavior, shop and stats responses, 401 on missing token, purchase error mapping
    - _Requirements: 28.3, 30.1, 30.2, 35.1, 38.2, 38.4, 38.6, 38.7_

- [x] 13. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 14. Frontend foundation
  - [x] 14.1 Scaffold frontend project and theme
    - Vite + React + TypeScript + Tailwind in `frontend/`, Vitest + React Testing Library + fast-check, `theme/tailwind.config.ts` horror palette (background luminance <= 0.10, contrast >= 4.5:1, single horror typeface), `theme/motion.ts` and `useReducedMotion`, env vars `VITE_API_BASE_URL` and `VITE_SOCKET_URL`
    - _Requirements: 32.1, 32.4, 32.5, 32.6, 34.2_

  - [x] 14.2 Implement domain types and Zustand store
    - `types/domain.ts` mirroring backend schemas (Typed_Buffer entries `{c}` and `{c:null, phantom:true}`), store slices: session, room, match, connection
    - _Requirements: 29.4, 31.4, 36.10_

  - [x] 14.3 Implement socket and HTTP clients
    - `realtime/socket.ts` (websocket-only transport, token in `auth`, automatic reconnect), `eventHandlers.ts` binding server events to store updates, `api/*` clients with Bearer header, token in localStorage
    - _Requirements: 31.9, 35.4, 31.10, 39.2_

  - [x] 14.4 Implement clock offset estimation
    - `realtime/clockSync.ts` pure median-RTT offset from at least 5 samples at connect and every 30 s, and `hooks/useClockOffset.ts`
    - _Requirements: 7.2, 7.8, 17.2_

  - [ ]* 14.5 Write property test for clock offset
    - **Property 15: Clock-offset estimation uses the median-RTT sample**
    - **Validates: Requirements 7.8**

  - [x] 14.6 Implement keystroke reconciliation
    - `realtime/reconciliation.ts` pure entry-by-entry content comparison of predicted vs authoritative buffer, replace on any difference, pending keystrokes kept pending, resync request when a rejection carries no buffer
    - _Requirements: 36.14, 36.16_

  - [x] 14.7 Implement sequence tracker
    - `realtime/sequenceTracker.ts`: Event_Id and Sequence_Number bookkeeping, one retransmission after 1 s on the same connection only, 2 s resync trigger, rejection-specific continuation rules, discard on reconnect/gap/resync
    - _Requirements: 14.3, 14.4, 24.7, 36.15, 36.16, 36.19, 40.8_

  - [ ]* 14.8 Write property test for reconciliation
    - **Property 46: Reconciliation always converges to the authoritative buffer (frontend)**
    - **Validates: Requirements 36.14, 36.15, 36.16**

  - [ ]* 14.9 Write property test for sequence continuation
    - **Property 47: Sequence continuation never reuses a consumed number (frontend)**
    - **Validates: Requirements 14.4, 36.15, 36.19**

- [x] 15. Frontend screens
  - [x] 15.1 Implement app routing, landing and username entry
    - `App.tsx` router with placeholder pages for all screens, `LandingPage`, `UsernameEntryPage` with Username validation messages, token restore, invalid-token fallback, navigation driven by Room_State within 500 ms
    - _Requirements: 1.2, 1.3, 1.5, 31.1, 31.2, 31.3, 31.4_

  - [x] 15.2 Implement create/join room and lobby
    - `CreateJoinRoomPage` (uppercase Room_Code input, server errors beside field), `LobbyPage`, `MemberList`, `ReadyToggle`, `RoomCodeDisplay` (Username, Ready, Host, code)
    - _Requirements: 3.1, 4.2, 4.3, 4.4, 5.1, 5.2, 31.8_

  - [x] 15.3 Implement typing arena
    - `TypingArenaPage`, `PassageDisplay` (correct, Mistake, Phantom_Placeholder marking, cursor marker), `TypingInput` (discard paste/drop/cut/composition, auto-repeat, modifier-Backspace; one Keystroke per press with new Event_Id), `OpponentProgressLane`, `RaceTimer` derived from server timestamps, countdown 3-2-1 with disabled input, local WPM/accuracy updated at least once per second, prediction plus reconciliation
    - _Requirements: 7.2, 7.4, 10.2, 10.3, 10.6, 11.6, 11.7, 12.2, 14.1, 14.2, 14.3, 21.11, 31.6_

  - [x] 15.5 Implement shop
    - `ShopPage`, `ShopItem`: description, duration, price, balance, owned charges, client-generated Purchase_Id, quantity 1-10, replace displayed values with server values
    - _Requirements: 28.1, 28.11, 29.4, 27.4_

  - [x] 15.6 Implement match results screen
    - `MatchResultsPage`: rank, Username, WPM, accuracy, finish time or DNF, Coins granted; Winner highlight or "no winner" message; finish and Winner announcements
    - _Requirements: 31.5, 32.3, 9.2, 9.8_

  - [x] 15.7 Implement statistics and history
    - `StatisticsPage`, `StatsSummary`, `MatchHistoryTable` (20 most recent), themed empty state
    - _Requirements: 30.1, 30.2, 30.4_

  - [x] 15.4 Implement power UI and effect overlays
    - `PowerBar` (charges, cooldown, disabled states, Alt+1..4 via `useKeyboardShortcuts`), `TargetSelector` (preselect with two players), `EffectOverlay` (Flip 180° rotation with readable indicators, Fog blur >= 4 px with unblurred cursor, Armed_Character marker, placeholder glyphs), distinct start/expiry cues, expiry driven by server messages
    - _Requirements: 15.9, 16.4, 16.5, 17.2, 18.1, 18.3, 18.4, 18.5, 19.12, 20.1, 20.3, 20.4, 20.5, 21.11, 31.7, 32.2_

  - [x] 15.8 Implement connectivity and error UX
    - `ReconnectingBanner` within 2 s of drop, `room_lost` handling back to landing, `ThemedError` mapping every error code to themed copy, reduced-motion fallbacks, disconnected-opponent display with last known Progress
    - _Requirements: 23.3, 24.5, 31.9, 31.10, 32.4, 32.7_

  - [ ]* 15.9 Write frontend component tests
    - TypingInput discards paste/composition/auto-repeat, PassageDisplay marking, effect overlays per Power, shop purchase flow, results Winner/no-winner rendering, reconnect banner, themed errors
    - _Requirements: 14.1, 14.2, 20.1, 28.1, 31.5, 31.9, 32.7_

- [x] 16. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 17. Integration, security and load tests
  - [x]* 17.1 Write Socket.IO end-to-end integration tests
    - Handshake rejection, create → join → ready → countdown → race → finish → results → rematch, reconnect within and after grace, resync, countdown cancellation, restart/`room_lost`, unpaid reprocessing and cap across concurrent Matches
    - _Requirements: 7.1, 7.5, 9.7, 24.1, 24.5, 26.5, 26.9, 35.2, 36.16, 39.2, 39.4_

  - [ ]* 17.2 Write power integration scenarios
    - All four Powers end-to-end including one scenario per interaction-matrix row, charge persistence before broadcast, expiry after Caster Finish/disconnect
    - _Requirements: 15.8, 17.11, 22.18_

  - [ ]* 17.3 Write load test
    - Harness simulating 20 concurrent 4-player RACING Rooms asserting p95 keystroke ack at most 250 ms and progress broadcast at most 500 ms
    - _Requirements: 12.3, 33.5, 36.10_

  - [ ]* 17.4 Write security and abuse tests
    - Origin allow-list, per-operation limits end-to-end, 5-window Event_Budget disconnect versus isolated violation, secret absence in logs/errors and production frontend build output
    - _Requirements: 34.2, 34.9, 35.5, 35.6, 37.8, 40.3_

- [x] 18. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 19. Public 1-vs-1 matchmaking backend (amendment, Requirement 42)
  - [x] 19.1 Implement the pure matchmaking queue
    - `domain/matchmaking.py`: `QueueEntry`, `MatchmakingQueue` with `enqueue` (idempotent), `cancel`, `contains`, `pop_pair` (two smallest `(enqueued_at, arrival_seq)` keys), `reinsert_by_enqueue_time`; all take explicit `now`, no I/O
    - _Requirements: 42.1, 42.3, 42.4, 42.7, 42.10, 42.11, 42.14_

  - [x] 19.2 Add matchmade Room support to the domain and configuration
    - `domain/room.py`: `Room.matchmade` and `Room.match_found_pending` flags, `RoomRegistry.create_matchmade_room` (both members, earlier entry Host, single-room index for both), `join_room` rejects a matchmade Room with `RoomNotFound`, 2-member cap
    - `config.py`: `match_found_delay_seconds` (default 2), `matchmaking_event_limit` (10), `matchmaking_event_window_seconds` (60), validated at startup; new error codes `already_searching`
    - _Requirements: 27.1, 27.3, 42.10, 42.15, 42.20, 42.25_

  - [x] 19.3 Implement the matchmaking service and the match-found flow
    - `services/matchmaking_service.py`: lock-guarded enqueue, eligibility (`room_code_of`, one entry per Player), event rate limit, pairing, re-queue by original enqueue time, `is_searching`, `remove_on_disconnect`, logging
    - `services/room_service.py`: `create_matchmade_room`, `MATCH_FOUND_END` timer and worker handler (set both Ready, call `_maybe_start_countdown`), leave and channel-lost handling while `match_found_pending` (delete the Room, return the remaining Player for re-queue)
    - _Requirements: 42.1, 42.2, 42.3, 42.5, 42.9, 42.10, 42.11, 42.13, 42.14, 42.16, 42.17, 42.18, 42.19, 42.20, 42.23, 42.24_

  - [x] 19.4 Implement Socket.IO matchmaking handlers and lifecycle hooks
    - `realtime/handlers_matchmaking.py`: `find_match`, `cancel_match_search`, `match_search_status`, `match_found` payload models in `schemas/socketio_schemas.py`; enter both `sid` values into the Room's Socket.IO room on pairing
    - `realtime/handlers_room.py`: `already_searching` guard on `create_room` and `join_room`; `realtime/connection_lifecycle.py`: remove the Queue_Entry on disconnect, treat a disconnect during the match-found delay as leaving, send IDLE `not_searching` on every established channel; `main.py` wiring
    - _Requirements: 42.1, 42.2, 42.4, 42.5, 42.6, 42.7, 42.8, 42.9, 42.12, 42.14, 42.15, 42.20, 42.21, 42.22, 35.3_

  - [ ]* 19.5 Write property test for FIFO pairing
    - **Property 48: Matchmaking pairs the two earliest entries (FIFO)**
    - **Validates: Requirements 42.10, 42.11**

  - [ ]* 19.6 Write property test for single placement
    - **Property 49: No Player is in two places at once**
    - **Validates: Requirements 42.1, 42.2, 42.4, 42.5, 3.2**

  - [ ]* 19.7 Write property test for idempotent cancel and disconnect
    - **Property 50: Cancel, repeated find and disconnect are idempotent and removing**
    - **Validates: Requirements 42.3, 42.7, 42.8, 42.9**

  - [ ]* 19.8 Write property test for re-queue position
    - **Property 51: Re-queue preserves queue position**
    - **Validates: Requirements 42.14**

  - [ ]* 19.9 Write property test for matchmade Rooms
    - **Property 52: Matchmade Rooms cannot be joined by code and stay at two members**
    - **Validates: Requirements 42.15**

  - [x] 19.10 Write the end-to-end matchmaking integration test
    - Socket.IO test with two authenticated clients: `find_match` (SEARCHING status with server timestamps), pairing and `match_found` (Room_Code, opponent Username), automatic `match_countdown` after the delay with no Ready action, race to Finish, results and rewards identical to a private Room, rematch with Ready rules, leave then `find_match` ("Find new match") and a second pairing
    - Also cover: cancel and repeated cancel, repeated `find_match`, disconnect while searching, opponent leaves or disconnects during the match-found delay (re-queue with `opponent_left`), `join_room` by the matchmade code (`room_not_found`), `create_room` while searching (`already_searching`), `find_match` inside a Room (`already_in_room`), purchase while searching, event rate limit, IDLE `not_searching` on reconnect and after a simulated restart
    - _Requirements: 42.1, 42.2, 42.3, 42.5, 42.6, 42.7, 42.8, 42.9, 42.10, 42.12, 42.13, 42.14, 42.15, 42.16, 42.17, 42.18, 42.19, 42.20, 42.21, 42.22_

- [x] 20. Frontend redesign "THE MIDNIGHT FREQUENCY" and matchmaking screens (amendment, Requirements 31, 32, 42)
  - [x] 20.1 Implement design tokens, fonts and texture
    - `theme/palette.ts`, `theme/tailwind.config.ts`, `index.css`: palette tokens, Space Grotesk and IBM Plex Mono (self-hosted), tabular numerals, static grain/scanline overlay excluded from the typing area; `theme/motion.ts` allowed motion presets and reduced-motion fallbacks
    - _Requirements: 32.1, 32.4, 32.5, 32.8, 32.9, 32.10, 32.11_

  - [x] 20.2 Implement the app shell and navigation
    - `components/shell/AppShell.tsx`, `NavBar.tsx` (PLAY, ARMORY, ARCHIVE, PROFILE), `BalanceBadge.tsx`; extend `state/nav.ts` and `App.tsx`; arena owns the full viewport during COUNTDOWN and RACING
    - _Requirements: 31.1, 31.4, 31.11_

  - [x] 20.3 Add matchmaking state and socket bindings
    - `types/domain.ts`, `state/store.ts` (matchmaking slice), `realtime/eventHandlers.ts` (`match_search_status`, `match_found`), `realtime/matchmaking.ts` (emit helpers for `find_match`, `cancel_match_search`); `match_found` is authoritative over a local cancelled state; IDLE `not_searching` returns to the landing page with a notice
    - _Requirements: 42.6, 42.12, 42.21, 31.4_

  - [x] 20.4 Implement Landing/Station, Searching and Match found screens
    - `pages/LandingPage.tsx` (Find match, Create room, Join with code), `pages/SearchingPage.tsx` with `components/matchmaking/SearchTimer.tsx` (elapsed time from server timestamps and clock offset, Cancel action), `pages/MatchFoundPage.tsx` with `OpponentCard.tsx` ("FREQUENCY LOCKED", opponent Username, planned start countdown)
    - _Requirements: 31.1, 31.3, 42.6, 42.7, 42.12, 42.19_

  - [x] 20.5 Restyle Lobby/Frequency Room and create/join
    - `LobbyPage.tsx`, `CreateJoinRoomPage.tsx`, `components/lobby/*`; matchmade Room shows "Find new match" (leave then find) and no share prompt; `already_searching` copy
    - _Requirements: 31.1, 31.8, 42.15, 42.17, 32.7_

  - [x] 20.6 Restyle the typing arena
    - `TypingArenaPage.tsx`, `components/arena/*`, `components/powers/*`: Passage as the focal point, IBM Plex Mono and tabular numerals, no texture over the Passage, existing effects and reconciliation behaviour unchanged
    - _Requirements: 31.6, 32.5, 32.10, 32.11, 32.12_

  - [x] 20.7 Restyle the Armory (shop)
    - `ShopPage.tsx`, `components/shop/*`: palette, typography, balance in the header; behaviour unchanged
    - _Requirements: 28.1, 31.11, 32.8, 32.9_

  - [x] 20.8 Implement Results / Transmission Archived
    - `MatchResultsPage.tsx`, `components/results/*`: server-reported race duration, Coins actually granted (with capped marker), rematch, return to Station, "Find new match" for a matchmade Room
    - _Requirements: 31.5, 31.13, 42.17_

  - [x] 20.9 Restyle the Archive (statistics and history)
    - `StatisticsPage.tsx`, `components/stats/*`: palette, tabular numerals, themed empty state
    - _Requirements: 30.1, 30.2, 30.4, 32.9_

  - [x] 20.10 Implement the Profile screen
    - `pages/ProfilePage.tsx`: Username, balance and Inventory from `/api/me` and `/api/inventory` only, sign-out (clear token via `api/tokenStorage.ts`, reset store, return to username entry); no new endpoint
    - _Requirements: 31.12_

  - [x] 20.11 Update error copy and connectivity components
    - `components/common/errorCopy.ts`, `ThemedError.tsx`, `ReconnectingBanner.tsx`, `ConnectionNotice.tsx`: themed copy for `already_searching`, `rate_limited` on matchmaking, search lost; palette and typography
    - _Requirements: 32.7, 31.9, 42.21_

  - [x] 20.12 Write the frontend matchmaking flow test
    - Vitest and React Testing Library with a mocked socket: Find match shows Searching with elapsed time from server timestamps, cancel returns to the landing page, `match_found` shows "FREQUENCY LOCKED" with the opponent Username and then the arena countdown without a Ready step, `opponent_left` returns to Searching, IDLE `not_searching` returns to the landing page with a notice, and "Find new match" from Results leaves and searches again
    - _Requirements: 31.4, 42.6, 42.7, 42.12, 42.13, 42.14, 42.17, 42.21_

  - [ ]* 20.13 Write theme conformance tests
    - Token file: each background relative luminance at most 0.10, text and typing text contrast at least 4.5:1 on background, surface and raised (including the overlay at maximum opacity); one Display_Typeface for all headings; reduced-motion removes flicker and sweeps; no import of `src/dev/` fixtures in the production bundle; no Service_Credential in build output
    - _Requirements: 32.1, 32.5, 32.8, 32.9, 32.10, 32.11, 31.14, 34.2_

  - [ ]* 20.14 Write component tests for shell and Profile
    - Navigation labels and header balance, Profile data source and sign-out, results actions, absence of chat UI
    - _Requirements: 31.11, 31.12, 31.13, 31.15_

- [x] 21. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 22. Repair the codebase and restore timed matches (backend, amendment A, Requirement 43)
  - [x] 22.1 Restore a green hermetic suite
    - Fix the syntax error in `tests/integration/test_e2e_matchmaking.py` (line 20, literal `` `n `` inside the import from `test_e2e_socketio`) and every other collection error; run `pytest tests/unit` and `pytest --collect-only` until both are clean
    - Inventory half-reverted modules (`domain/match.py`, `ranking.py`, `typing_engine.py`, `room.py`, `realtime/broadcast.py`, `repositories/matches_repo.py`, `stats_repo.py`, `services/economy_service.py`, `power_service.py`, `match_service.py`, `room_service.py`, `main.py`, `config.py`) and record each missing symbol (for example `text_stream`, `min_stream_length`, `match_duration_seconds`) before fixing it
    - _Requirements: 43.24_

  - [x] 22.2 Add timed configuration keys, Text_Stream and the startup library check
    - `config.py`: `match_duration_seconds` (120), `min_stream_length` (3700), `racing_disconnect_grace_seconds` (20), `participation_wpm_threshold` (10), validation that `min_stream_length` exceeds bucket rate times duration plus capacity, and the `HEXTYPE_TEST_CONFIG_OVERRIDES` mapping honoured only when `HEXTYPE_INTEGRATION_DB` is `1`
    - Recreate `domain/text_stream.py` (`build_stream`, `check_library`, `LibraryTooShort`), pure and I/O free, and keep the startup check in `main.py`
    - _Requirements: 43.1, 43.2, 43.3, 43.4, 43.25, 27.3_

  - [x] 22.3 Restore migrations 0005 and 0006 under the same filenames
    - Recreate `migrations/0005_timed_matches.sql` (`matches.duration_seconds`, `matches.passage_ids`, `match_players.correct_chars`) and `0006_more_passages.sql` (26 Passages in total) with the same intent, written idempotently (`IF NOT EXISTS`, `ON CONFLICT DO NOTHING`); do not run them against the user's database
    - Verify read-only with `missing_migrations` that the runner reports nothing missing; add migration unit tests like those of 0001 to 0004; any new schema change uses 0007 or higher
    - _Requirements: 43.24_

  - [x] 22.4 Complete the typing engine timed path
    - `domain/typing_engine.py`: Correct_Chars against the Text_Stream, `net_wpm`, last-progress tracking (time and Room_Queue_Sequence), compact acknowledgement fields (`buffer_length`, tail of 64, CRC-32 `buffer_digest` with 0x00 for placeholders), no Finish by completing the text (buffer-full stays NO_OP)
    - _Requirements: 43.8, 43.9, 43.19, 10.5, 12.6_

  - [x] 22.5 Make match, ranking and economy timed paths consistent
    - `domain/match.py`, `domain/ranking.py`, `domain/economy.py`, `domain/room.py`: `close_reason` (DEADLINE wins), full-time and DNF ranking keys, Winner rule, `dnf_correct_chars`, exact integer threshold and accuracy tests, racing grace 20 s, `begin_racing` with one signature
    - _Requirements: 43.10, 43.11, 43.12, 43.13, 43.14, 43.15, 43.16_

  - [x] 22.6 Implement the deadline rule, timer and closure in the services
    - `match_service.py`: `_handle_begin_racing` uses `match_duration_seconds`, `schedule_deadline` timer submitting `MATCH_DEADLINE` (cancelled on closure and Room deletion), the deadline rule at the head of Keystroke and activation handlers (close then MATCH_CLOSED), `TimedClosedMatchResult` construction, `winner_declared` before `match_results`
    - `room_service.py`, `power_service.py`, `background_jobs.py`: stream built at Countdown, racing grace, deadline DNF for disconnected players, 250 ms sweep as backstop, Effects cleared at closure
    - _Requirements: 43.5, 43.6, 43.7, 43.13, 43.14, 43.30, 17.5_

  - [x] 22.7 Complete broadcast views and Socket.IO schemas
    - `realtime/broadcast.py`, `schemas/socketio_schemas.py`, handlers: `match_countdown` (stream, duration), `match_started` (`deadline_time`), compact acks and rejections, full buffer only in `resync` and `reconnected_state`, `progress_update` entries, `match_results` fields, no `player_finished`
    - _Requirements: 43.4, 43.19, 43.20, 43.21, 43.22, 43.23_

  - [x] 22.8 Complete persistence and statistics
    - `repositories/matches_repo.py`, `stats_repo.py`, `economy_service.py` (`close_and_pay`): store `duration_seconds`, `passage_ids`, `correct_chars`, `peak_progress` audit value; rewards through the unchanged payment transaction and Reward_Cap; best and average WPM from FINISHED rows only; legacy rows (null `passage_ids`) still readable
    - _Requirements: 43.15, 43.16, 43.17, 43.18, 43.24, 26.2_

  - [x] 22.9 Remove superseded first-to-finish code
    - Delete the legacy branches (`self._timed` toggles, `post_finish_window`, `max_race_duration`, `player_finished`, Finish ranking, finisher-based entitlements) and their tests; keep one match path; update `app_config` readers so ignored seed keys do not fail validation
    - _Requirements: 43.1, 43.10, 43.23_

  - [x] 22.10 Backend unit tests for the timed path
    - Config validation, `text_stream`, typing engine timed behaviour, ranking and Winner, economy thresholds, deadline rule in `match_service`, grace and DNF at the deadline, broadcast payloads, stats; update `test_match_timed.py`, `test_ranking_timed.py`, `test_economy_timed.py`
    - _Requirements: 43.1 to 43.23_

  - [x] 22.11 Integration tests with the test-only config override
    - Socket.IO tests with `HEXTYPE_INTEGRATION_DB=1` and `HEXTYPE_TEST_CONFIG_OVERRIDES` for matches of a few seconds: deadline closure within tolerance, MATCH_CLOSED after the deadline, Winner and ranking, disconnect at the deadline, rewards and cap, compact acks and resync, reconnect with full state, matchmaking flow (fixed `test_e2e_matchmaking.py`); override ignored without `HEXTYPE_INTEGRATION_DB=1`
    - _Requirements: 43.5, 43.6, 43.12, 43.14, 43.15, 43.20, 43.25_

  - [ ]* 22.12 Write property tests for timed matches
    - **Property 53: The deadline rule is uniform**
    - **Property 54: Text_Stream bounds and uniqueness**
    - **Property 55: Score is never increased by mistakes or placeholders**
    - **Property 56: Ranking is a strict total order**
    - **Property 57: Winner rule**
    - **Property 58: Timed reward entitlements**
    - **Property 60: Disconnect at the deadline**
    - **Validates: Requirements 43.1, 43.2, 43.3, 43.5, 43.8, 43.9, 43.10, 43.11, 43.12, 43.14, 43.15, 43.16**

- [x] 23. Frontend data layer for timed matches and removal of leftover 3D code (Requirement 43, 44)
  - [x] 23.1 Remove the leftover 3D tree, packages and assets
    - Delete `src/scene/`, `src/dev` fixtures that import it, `public/assets/models`, `public/assets/textures`; remove `three`, `@react-three/*`, `postprocessing`, `maath`, `@types/three`, `@gltf-transform/cli` and `@fontsource/space-grotesk` from `package.json` and the lockfile; delete tests that reference deleted helpers; `npm run typecheck` and `npm test` pass
    - _Requirements: 44.10_

  - [x] 23.2 Implement the buffer digest with incremental CRC
    - `realtime/bufferDigest.ts`: CRC-32 IEEE step function and a prefix-state stack (O(1) append and Backspace), `digestOf(buffer)`, tail helper
    - _Requirements: 43.19, 43.29_

  - [x] 23.3 Implement compact reconciliation and the sequence tracker changes
    - `realtime/reconciliation.ts`: compare length, tail and digest with the predicted buffer as of the acknowledged sequence, request `resync` on any difference, rebuild the CRC stack from the resync answer; `sequenceTracker.ts` unchanged semantics
    - _Requirements: 43.29, 36.15, 36.16_

  - [x] 23.4 Update store, types and event handlers
    - `types/domain.ts`, `state/store.ts`: `deadlineTimeMs`, `matchDurationSeconds`, `streamText`, per-player `correctChars`, results rows with `score`, `coins_capped`; `eventHandlers.ts` for the changed events (`match_countdown`, `match_started`, `progress_update`, `winner_declared`, `match_results`, compact acks); `layoutStream` produces a window of about 3 lines around the cursor
    - _Requirements: 43.21, 43.22, 43.23, 43.26, 43.27, 43.28_

  - [x] 23.5 Update frontend unit tests
    - Tests for digest, reconciliation, layout window, timer derived from `deadline_time` and the clock offset, store updates; fix or delete broken leftover tests
    - _Requirements: 43.26, 43.27, 43.28, 43.29_

  - [ ]* 23.6 Write property tests for the digest and reconciliation
    - **Property 59: Buffer digest equivalence**
    - **Property 61: Compact reconciliation converges**
    - **Validates: Requirements 43.19, 43.20, 43.29**

- [x] 24. RED ROOM foundations (Requirement 44)
  - [x] 24.1 Install `motion` and the fonts and verify versions
    - Install `motion`, `@fontsource/butcherman`, `@fontsource/playfair-display`, `@fontsource/inter` (latin subsets, needed weights only); build and run a smoke test to verify `motion` works with the installed React 19; if it fails, implement the presets in `theme/motion.ts` with CSS keyframes and record the decision
    - _Requirements: 44.5, 44.11_

  - [x] 24.2 Implement tokens, Tailwind config and contrast tests
    - `theme/palette.ts`, `tailwind.config.ts`, `index.css`: the colors of Requirement 44.1 and font families; unit test that every text/surface pair is at least 4.5:1 and blood is never used as text color
    - _Requirements: 44.1, 44.2, 44.3, 44.4, 44.5, 44.6_

  - [x] 24.3 Implement the SVG filter kit
    - `components/kit/`: `SvgDefs`, `BrushButton`, `TornPanel`, `TornEdge`, `PhotoCard`, `Stamp`, `Grain`, `Vignette`, `Splatter` (3 original variants), `CinematicHero`, `InkRing`, `RedThread`; no raster grunge; component tests
    - _Requirements: 44.7, 44.8_

  - [x] 24.4 Implement motion presets and reduced-motion handling
    - `theme/motion.ts`, `useReducedMotion`, `MotionConfig reducedMotion="user"`: page transitions, reveal, stamp, ink spread, parallax, fog drift; reduced motion removes parallax, drift and spread and limits fades to 200 ms; flash-rate unit check for every preset
    - _Requirements: 44.11, 44.12, 44.13_

  - [x] 24.5 Prepare photography and credits
    - `scripts/images/prepare.mjs`: download about 8 dark photographs from Pexels or Unsplash (no login), convert to AVIF and WebP at 640, 1280 and 1920 px, write `public/images/`; rewrite `frontend/ASSET_CREDITS.md` with file, source URL, photographer, license and date; delete Poly Haven entries; test that credits and files match
    - _Requirements: 44.9, 44.10, 44.27_

  - [x] 24.6 Re-theme the app shell and navigation
    - `components/shell/AppShell.tsx`, `NavBar.tsx`, `BalanceBadge.tsx`: PLAY, ARMORY, ARCHIVE, PROFILE (re-themed labels), Coin balance in the header, chrome hidden in RACING
    - _Requirements: 44.14, 44.24_

  - [x] 24.7 Build the Playwright harness
    - `frontend/tests/e2e/`: a server launcher that starts backend and frontend with the test database and `HEXTYPE_INTEGRATION_DB=1` overrides, a screenshot helper (1280x800 and 1024x768), a contrast checker on computed colors, a flash-rate checker, a third-party request log, and cleanup of test players
    - _Requirements: 44.28_

- [x] 25. Arena in RED ROOM style (first screen)
  - [x] 25.1 Timed HUD, windowed passage and lanes
    - `TypingArenaPage.tsx`, `components/arena/*`: 120 to 0 timer from `deadline_time` and the clock offset (amber in the last 10 s), windowed Passage_Area (about 3 lines, constant per-keystroke DOM work, bone caret, Mistakes in blood-text with tint and underline), thin red trail lanes scaled to the leader, local WPM, accuracy and correct chars next to the Passage_Area, no overlays over the Passage_Area, chrome hidden
    - _Requirements: 43.26, 43.27, 43.28, 44.6, 44.7, 44.14, 44.15, 44.16, 44.20_

  - [x] 25.2 Power cards and effect visuals
    - `components/powers/*`, `EffectOverlay`: cursed-item cards with Alt+1 to Alt+4, Flip rotates only the Passage_Area, Double Tap armed marker "press again", Fog blurs text and not the caret, Phantom placeholder glyph as a Mistake; restrained state cues
    - _Requirements: 44.16, 44.20, 44.21_

  - [x] 25.3 Real-browser check of the Arena
    - Playwright: screenshots in each state (countdown, racing, last 10 s, each Effect, results hand-off), contrast and flash checks, DOM check that no overlay intersects the Passage_Area
    - _Requirements: 44.7, 44.13, 44.28_

- [x] 26. Landing and Username entry
  - [x] 26.1 Implement the landing "house" and the guest book
    - `LandingPage.tsx` with `CinematicHero`, serif headline, `BrushButton` FIND MATCH, Create room and Join with code, side rail with Coin balance and owned charges (real data only); `UsernameEntryPage.tsx` as a guest book; Playwright screenshots
    - _Requirements: 44.17, 44.18, 44.24_

- [x] 27. Searching and Match found
  - [x] 27.1 Implement the searching and match-found screens
    - `SearchingPage.tsx` with `InkRing`, server elapsed time, cancel; `MatchFoundPage.tsx` with two `PhotoCard`s, `RedThread` VS slash, automatic hand-off to the Countdown; update the matchmaking flow test; Playwright screenshots
    - _Requirements: 44.18_

- [ ] 28. Lobby
  - [ ] 28.1 Implement the lobby
    - `LobbyPage.tsx`, `components/lobby/*`: Room_Code on a torn tag, 4 photo slots with "awaiting a soul", Ready as a `Stamp`, loadout, Find new match in a matchmade Room; Playwright screenshots
    - _Requirements: 44.19_

- [ ] 29. Results
  - [ ] 29.1 Implement "case closed"
    - `MatchResultsPage.tsx`, `components/results/*`: Winner `PhotoCard` with SURVIVOR `Stamp`, evidence-report table (rank, name, net WPM, accuracy, Correct_Chars, DNF, Coins with CAPPED marker), duration, rematch, Find new match, return; no Winner notice; Playwright screenshots
    - _Requirements: 43.23, 44.22_

- [x] 30. Armory
  - [x] 30.1 Implement "cursed relics"
    - `ShopPage.tsx`, `components/shop/*`: original SVG illustration per Power, torn price tag, purchase feedback, balance; Playwright screenshots
    - _Requirements: 44.23_

- [ ] 31. Archive and Profile
  - [ ] 31.1 Implement "case files" and the profile poster
    - `StatisticsPage.tsx`, `components/stats/*` (pinned stats, file entries, WPM trend `RedThread` from FINISHED rows, themed empty state); `ProfilePage.tsx` as a "missing person" poster with sign-out confirmation; real data only; Playwright screenshots
    - _Requirements: 43.18, 44.23, 44.24_

- [ ] 35. Backend power roster foundation (Requirement 45, amendment)
  - [ ] 35.1 Update configuration and migration 0007 for the ten-Power roster
    - `app/config.py`: `POWERS` 10-tuple, `SELF_POWERS`/`OFFENSIVE_POWERS`, `POWER_CATEGORY`, new `price.*`/`duration.*` `_SPEC` entries (roster defaults, `DOUBLE_TAP_CURSE` at 75/6), remove `price.FLIP_CURSE`/`price.FOG_OF_FEAR`/`duration.FLIP_CURSE`/`duration.FOG_OF_FEAR`; write `migrations/0007_power_roster.sql` (charge conversion with merge-and-cap, inventory/purchases CHECK replacement keeping legacy purchase values, app_config upsert/delete), idempotent and within the migration runner's per-file transaction
    - _Requirements: 45.1, 45.2, 45.3, 45.42, 45.43, 45.44_

  - [ ]* 35.2 Write unit tests for configuration and migration 0007
    - Cover the new `_SPEC` defaults, removed legacy keys ignored not rejected, and (against a disposable schema) the charge-merge-and-cap, CHECK replacement and idempotent re-run of 0007
    - _Requirements: 45.1, 45.3, 45.42, 45.43, 45.44_

  - [ ] 35.3 Back up and apply migration 0007 to the user's database
    - Export `inventory` rows for FLIP_CURSE/FOG_OF_FEAR, `purchases` counts by power, and `price.*`/`duration.*` `app_config` rows to a timestamped file under a git-ignored `backend/.backups/`; tell the user migration 0007 is about to run; apply it with the existing migration runner; re-run the three export queries and verify the post-migration row counts match the documented conversion; never print `DATABASE_URL`
    - _Requirements: 45.42, 45.44, 45.45_

- [ ] 36. Backend power engine for the ten Powers (Requirement 45, amendment)
  - [ ] 36.1 Implement the Effect/Ward model and the amended activation validation
    - `app/domain/power_engine.py`: `Effect`, `Ward`, `ShiftedPositions`, `select_shifted_positions` (seeded by Match_Seed), amended `validate_activation` with the (e2) NOT_IN_LOADOUT and (l) NO_ACTIVE_CURSE checks and the Self_Power skip of check (h); `Room.start_countdown` draws and stores `match_seed`
    - _Requirements: 45.1, 45.2, 45.13, 45.14, 45.17, 45.22, 45.31_

  - [ ]* 36.2 Write property test for Self_Power targeting
    - **Property 63: Self_Power activation always targets the Caster**
    - **Validates: Requirements 45.13**

  - [ ]* 36.3 Write property test for Loadout gating
    - **Property 64: Loadout gating is exact**
    - **Validates: Requirements 45.10**

  - [ ]* 36.4 Write property test for Sudden Shift position selection
    - **Property 68: Sudden Shift expectation is a pure function of the seed and position**
    - **Validates: Requirements 45.17, 45.31**

  - [ ] 36.5 Implement Iron Will, Exorcism and the Ward lifecycle
    - `apply_ward_block`, EXORCISM's Curse-only clear keeping Wards and ADRENALINE_RUSH, cooldown/charge handling for a Ward-blocked activation
    - _Requirements: 45.22, 45.23, 45.26, 45.34_

  - [ ]* 36.6 Write property test for Iron Will blocking
    - **Property 65: Iron Will blocks exactly the first offensive activation**
    - **Validates: Requirements 45.23, 45.34**

  - [ ]* 36.7 Write property test for Exorcism scope
    - **Property 69: Exorcism clears Curses only**
    - **Validates: Requirements 45.22, 45.26**

- [ ] 37. Backend typing engine changes for the ten Powers (Requirement 45, amendment)
  - [ ] 37.1 Implement Sudden Shift expectation and QWERTY adjacency
    - `app/domain/typing_engine.py`: `expected_char(passage, pos, shifted)` used by `apply_normal_typing`, the Double Tap paths and `correct_prefix_length`/ranking instead of direct `passage[i]` indexing; `QWERTY_ADJACENT` table and `qwerty_adjacent(a, b)`
    - _Requirements: 45.17, 45.29, 45.37_

  - [ ] 37.2 Implement Backspace Ban, Adrenaline Rush correction and Blood Tax truncation
    - New S7 guard for `BACKSPACE_BAN` (full NO_OP); `apply_adrenaline_correction` applied at S10 before DT/PF dispatch; `apply_blood_tax_truncation` applied at S11 after a Typo, recomputing `correct_prefix_len`/`crc_stack` and recording `removed_count`
    - _Requirements: 45.19, 45.20, 45.21, 45.28, 45.35, 45.36, 45.46_

  - [ ]* 37.3 Write property test for Adrenaline Rush correction
    - **Property 67: Adrenaline Rush correction is exactly case-mismatch-or-adjacent**
    - **Validates: Requirements 45.21, 45.36**

  - [ ]* 37.4 Write property test for Blood Tax truncation
    - **Property 66: Blood Tax truncation never increases the buffer and never goes below zero**
    - **Validates: Requirements 45.20, 45.35**

  - [ ]* 37.5 Write unit tests for Backspace Ban and the digest after Blood Tax
    - A banned Backspace leaves state unchanged and consumes its sequence number; a Blood Tax truncation yields a `buffer_digest` matching the shortened buffer
    - _Requirements: 45.19, 45.46_

- [ ] 38. Backend Loadout, services and socket payloads (Requirement 45, amendment)
  - [ ] 38.1 Implement the Loadout store and `set_loadout` handler
    - `RoomMember.loadout`, `room_service.set_loadout` (validation: size, duplicates, membership in `POWERS`, owned charge), `handlers_room.py: set_loadout` event; `Match.loadout_snapshots` fixed and auto-filled at `start_countdown`, sent only to each Player's own session
    - _Requirements: 45.6, 45.7, 45.8, 45.9_

  - [ ] 38.2 Wire the power service and shop catalog to the ten-Power roster
    - `power_service.activate` enforces the amended validation order and Ward blocking; `economy_service.catalog`/`POWER_DESCRIPTIONS` return the Power_Category, duration (0 for EXORCISM) and price for the ten Powers from `GameConfig`; `handlers_power.py` payload changes (optional `target_player_id`, new rejection reasons, `removed_count`, blocked/cleansed notifications)
    - _Requirements: 45.4, 45.5, 45.10, 45.13, 45.14, 45.32, 45.33, 45.34_

  - [ ]* 38.3 Write unit tests for the shop catalog and socket payload shapes
    - Catalog entries for all ten Powers with category/duration/price; a Self_Power activation ack omits target; resync/reconnect answers include active Effects, Shifted_Positions, Ward state and the Loadout_Snapshot
    - _Requirements: 45.4, 45.32_

- [ ] 39. Backend integration tests for the power roster
  - [ ]* 39.1 Write backend integration tests for the power roster on the real database
    - With `HEXTYPE_INTEGRATION_DB=1`: a full purchase-to-activation flow for each of the ten Powers, migration 0007 applied to a disposable schema (conversion, CHECK replacement, idempotent re-run), and cleanup of every `e2e_` test row
    - _Requirements: 45.1, 45.42, 45.43, 45.44_

- [ ] 40. Checkpoint - Ensure backend power roster tests pass
  - Run the backend hermetic suite and the integration suite of task 39.1; ensure all tests pass, ask the user if questions arise.

- [ ] 41. Frontend data layer for the ten Powers and Loadout (Requirement 45, amendment)
  - [ ] 41.1 Update types, store and event handlers
    - `types/domain.ts`: `POWERS` 10-tuple, `ActivatePowerPayload.target_player_id` optional, new ack field for Blood Tax removal count, new rejection reasons `NOT_IN_LOADOUT`/`NO_ACTIVE_CURSE`/`LOADOUT_INVALID`/`NOT_IN_LOBBY`; store fields for the Loadout_Snapshot, Ward state and Shifted_Positions; event handlers for `set_loadout` ack, blocked/cleansed notifications and Blood Tax removal
    - _Requirements: 45.4, 45.6, 45.9, 45.32, 45.33, 45.39, 45.41_

  - [ ]* 41.2 Write property test for reconciliation under Sudden Shift and Blood Tax
    - For any predicted buffer with active Shifted_Positions or a pending Blood Tax removal, the client's rendered comparison matches the server's `expected_char`/truncated buffer after reconciliation
    - **Validates: Requirements 45.29, 45.37, 45.46**

  - [ ] 41.3 Implement the Lobby Loadout picker
    - `components/lobby/Loadout.tsx` rewritten as an up-to-4 picker over owned Powers calling `set_loadout`, showing the Alt+1..4 order and the `LOADOUT_INVALID`/`NOT_IN_LOBBY` themed errors
    - _Requirements: 45.6, 45.7, 45.8, 45.41_

  - [ ]* 41.4 Write component test for the Loadout picker
    - Selecting/deselecting up to 4 owned Powers, rejecting a 5th, rejecting an unowned Power, order reflected in the preview
    - _Requirements: 45.6, 45.7_

- [ ] 42. Frontend power cards, effect visuals and shop for the ten Powers (Requirement 45, amendment)
  - [ ] 42.1 Implement power cards bound to the Loadout_Snapshot
    - `components/powers/PowerArt.tsx` (ten Original_Art illustrations), `PowerBar.tsx`/`useKeyboardShortcuts` bound to `loadoutSnapshot[0..3]`, `TargetSelector.tsx` skipped for Self_Powers, `components/shop/*`/`ShopPage.tsx` showing Power_Category, description, duration and price for the ten Powers from server data only
    - _Requirements: 45.4, 45.5, 45.11, 45.12, 45.13, 45.38_

  - [ ] 42.2 Implement the effect visuals for the ten Powers
    - `EffectOverlay.tsx`, `EffectStateCue.tsx`, `PowerCue.tsx`: Shadow Flicker caret-radius darken with one fade in/out, Mirror Curse `scaleX(-1)` on the Passage_Area only, Sudden Shift uppercase rendering, Backspace Ban "Backspace sealed" cue, Ward "Ward up"/"Curse blocked" cues, Adrenaline "Adrenaline" cue, Blood Tax "Blood tax: N removed" cue; reduced-motion swaps fades for instant changes; no element flashing more than 3 times per second
    - _Requirements: 45.16, 45.18, 45.37, 45.39, 45.40_

  - [ ]* 42.3 Write unit tests for the effect visuals and shop catalog rendering
    - Each cue renders its themed text, Shadow Flicker keeps contrast inside the caret radius at 4.5:1 or more, the shop lists category/description/duration/price for all ten Powers from props/store data only
    - _Requirements: 45.16, 45.39, 45.4, 45.5_

- [ ] 43. Checkpoint - Ensure frontend power roster tests pass
  - Run the frontend typecheck, unit tests and build; ensure all tests pass, ask the user if questions arise.

- [ ] 44. Original visual language foundation (Requirement 46, amendment)
  - [ ] 44.1 Implement the emblem, wordmark and illustration set
    - `frontend/src/illustrations/`: `EmblemMark`, `Wordmark`, `HouseDoor`, `HallwayScene`, `ForestScene`, `RoomScene`, `SilhouetteFigure`, `DollFigure` as inline SVG in the RED ROOM palette; `kit/IllustrationCard.tsx` replacing `PhotoCard.tsx`; `CinematicHero.tsx` rewritten to use an inline illustration instead of `<picture>`; `favicon.svg` from `EmblemMark`
    - _Requirements: 46.1, 46.2, 46.3, 46.4, 46.5, 46.10_

  - [ ] 44.2 Remove the photograph pipeline and rewrite ASSET_CREDITS.md
    - Delete `public/images/`, `scripts/images/prepare.mjs`, `theme/images.ts`; update every importer (`LandingPage`, `UsernameEntryPage`, `MemberList`, `WinnerCard`, `MissingPoster`, `OpponentCard`, `EmptyState`, lobby slots) to the new illustration components; rewrite `frontend/ASSET_CREDITS.md` to list only the self-hosted font packages and an original-work statement
    - _Requirements: 46.2, 46.11, 46.12_

  - [ ]* 44.3 Write unit tests for the illustration set and credits file
    - Every illustration component renders without a network request, `ASSET_CREDITS.md` lists no photograph or Poly Haven asset, no `public/images` path remains in the build output
    - _Requirements: 46.2, 46.10, 46.12_

- [ ] 45. Ribbon strip, ink-bleed reveal and copy module (Requirement 46, amendment)
  - [ ] 45.1 Implement the Ribbon_Strip motif and the Passage_Area gap
    - `components/kit/RibbonStrip.tsx` and the wrapping layout change in the Arena so the strip sits at least 8 px from the Passage_Area text box and never overlaps it
    - _Requirements: 46.6, 46.15_

  - [ ] 45.2 Implement the ink-bleed reveal
    - `hooks/useInkBleedReveal.ts`, `theme/motion.ts` `inkBleed` preset (SVG turbulence/displacement/threshold ramp, mount-once via a ref guard, reduced-motion fallback to a fade of 200 ms or less); applied to headings and stamps outside the Arena only
    - _Requirements: 46.7, 46.8, 46.14_

  - [ ] 45.3 Implement the copy module and blocklist
    - `frontend/src/copy/` consolidating every user-facing string (merging with `errorCopy.ts`), `frontend/src/copy/blocklist.json` listing the Requirement 44 screen headings and operator-identified phrases, and a Vitest check that no exported string contains a blocklist entry
    - _Requirements: 46.9_

  - [ ]* 45.4 Write unit tests for the ribbon gap, the reveal and the blocklist check
    - DOM measurement asserting no overlap between `RibbonStrip` and the Passage_Area, the reveal runs once per mount and is skipped under reduced motion, the blocklist test fails on an injected echoed phrase and passes on the current copy
    - _Requirements: 46.6, 46.7, 46.9, 46.15_

- [ ] 46. Checkpoint - Ensure original visual language tests pass
  - Run the frontend typecheck, unit tests and build; ensure all tests pass, ask the user if questions arise.

- [ ] 47. Update existing Playwright specs for the new roster and visuals (Requirement 45, 46, amendment)
  - [ ] 47.1 Update the arena, armory and lobby Playwright specs
    - `tests/e2e/arena.spec.ts` (casts from the new Loadout-bound Alt+1..4, including a Self_Power and an Offensive_Power), `tests/e2e/armory.spec.ts` (ten Powers, categories, prices), `tests/e2e/flows.ts` helpers, lobby/loadout spec coverage; remove assertions on FLIP_CURSE/FOG_OF_FEAR and on removed photographs
    - _Requirements: 45.1, 45.6, 45.11, 46.2, 46.11_

  - [ ] 47.2 Update the archive/profile Playwright spec and the request/credits checks
    - `tests/e2e/archive-profile.spec.ts` for the new illustrations; add a third-party image request check and an `ASSET_CREDITS.md` consistency check to the Playwright harness
    - _Requirements: 46.2, 46.10, 46.12_

- [ ] 48. Checkpoint - Ensure updated Playwright specs pass
  - Run the updated Playwright suite; ensure all tests pass, ask the user if questions arise.

- [ ] 32. Connectivity, error copy, polish
  - [ ] 32.1 Re-theme connectivity and errors
    - `ReconnectingBanner.tsx`, `ConnectionNotice.tsx`, `ThemedError.tsx`, `errorCopy.ts`: RED ROOM copy for every error code including `MATCH_CLOSED` after the deadline and the new reasons of Requirement 45 (`NOT_IN_LOADOUT`, `NO_ACTIVE_CURSE`, `LOADOUT_INVALID`, `NOT_IN_LOBBY`)
    - _Requirements: 44.25, 32.7, 45.41_

  - [ ] 32.2 Polish accessibility, reduced motion, responsive and performance
    - Focus rings, aria-live regions, reduced-motion pass over all screens, 1024 px layouts, Original_Art illustrations sized within budget, landing transfer at most 1.5 MB, no third-party request, remove `src/dev` fixtures from the production bundle
    - _Requirements: 44.12, 44.13, 44.26, 46.10, 46.13, 46.14_

  - [ ]* 32.3 Write theme conformance and component tests
    - Token contrast, Passage_Area overlay absence (including the Ribbon_Strip gap), `ASSET_CREDITS.md` consistency, no `three` or `src/scene`, no photograph file, kit component snapshots, shell and Profile tests
    - _Requirements: 44.2, 44.7, 46.2, 46.10, 46.15_

- [ ] 33. Real-browser two-player test and screenshot set
  - [ ] 33.1 Play a full two-player match through the real UI
    - Playwright with two browser contexts and the test configuration override: username entry, find match, match found, countdown, typing in both contexts, picking a Loadout, an Offensive_Power activation and a Self_Power activation, deadline, results with Winner, rematch, Find new match; assertions on server-visible results
    - _Requirements: 43.5, 43.12, 43.23, 44.28, 45.6, 45.13_

  - [ ] 33.2 Capture and review the screenshot set and run the checks
    - Screenshots of every screen at 1280x800 and 1024x768, contrast check over rendered colors, flash-rate check, third-party request check (including images); fix findings
    - _Requirements: 44.2, 44.13, 44.26, 44.28, 46.16_

- [ ] 34. Final checkpoint - Ensure all tests pass
  - Run the backend hermetic suite, the integration suite, frontend typecheck, unit tests and build, and the Playwright suite; ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked `*` are optional (tests) and can be skipped for a faster MVP.
- Each property test lives in its own file (`test_prop_<NN>_*.py` or `prop<NN>.test.ts`) tagged `# Feature: hextype-mvp, Property N: <title>`, so parallel test tasks never write to the same file.
- Tasks 15.4 and 15.5 to 15.7 are numbered by theme, not by execution order; the dependency graph below governs ordering (15.4 runs after 15.3 because it integrates into the arena page).
- Checkpoints ensure incremental validation; unit tests cover examples and edge cases while property tests cover the universal properties.
- Tasks 19 to 21 were added by the matchmaking and "THE MIDNIGHT FREQUENCY" amendment. Tasks 1 to 18 and their status are unchanged. Backend matchmaking (19) precedes the frontend screens that use it (20.3 and later).
- Tasks 22 to 34 were added by the amendment that restores 120-second timed matches (Requirement 43, with codebase repair) and replaces the visual direction with the 2D RED ROOM presentation (Requirement 44). Tasks 1 to 21 and their statuses are unchanged; their first-to-finish and Midnight Frequency behaviour is superseded where the requirements say so.
- Order is 22, 23, 24, 25, then 26 to 32, then 33 and 34. Real-browser verification (tasks 25.3, 33.1 and 33.2) and the integration tests of 22.11 are not optional.
- Migrations 0005_timed_matches.sql and 0006_more_passages.sql are already applied in the user's database. Task 22.3 restores the files under the same names and never re-runs them; new schema changes use 0007 or higher.
- Tasks 35 to 47 were added by the power-roster and original-visual-language amendment (Requirements 45 and 46). Tasks 1 to 34 and their statuses are unchanged; task 30 (Armory) and tasks 26 to 29 and 31 (in progress) are revisited only through the renumbered tasks 32.1 to 33.2 below, which now also cover the new roster and visuals. Task 35.3 (applying migration 0007) must not run before task 35.1 is reviewed and must back up affected rows first; it is not optional despite following a config task.
- Order is 35 through 40 (backend power roster and its checkpoint), 41 through 43 (frontend Loadout/power cards/visuals and its checkpoint), 44 through 46 (original visual language and its checkpoint), 47 and 48 (updated Playwright specs and their checkpoint), then the renumbered 32, 33, 34. Tasks 32, 33 and 34 keep their original numbers but now also depend on the new tasks: 32.1 depends on 41.1 (new rejection reasons), 32.2 and 32.3 depend on 44 and 45 (illustrations, ribbon, credits), and 33.1/33.2 depend on 38 to 45 (Loadout, powers, visuals) so the real-browser pass exercises the finished roster and visuals, not the superseded ones.
- This workflow only produces planning artifacts. Begin execution by opening tasks.md and clicking "Start task" next to a task.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1"] },
    { "id": 2, "tasks": ["1.3", "2.2", "2.3", "3.1", "4.1"] },
    { "id": 3, "tasks": ["2.4", "3.2", "3.3", "3.4", "4.2", "4.3", "4.4", "4.5", "4.6", "5.1"] },
    { "id": 4, "tasks": ["3.5", "3.6", "3.7", "4.7", "4.8", "4.9", "5.2"] },
    { "id": 5, "tasks": ["3.8", "5.3", "5.4", "5.5", "5.6", "5.7", "5.8", "5.9"] },
    { "id": 6, "tasks": ["6"] },
    { "id": 7, "tasks": ["7.1", "7.3", "8.1"] },
    { "id": 8, "tasks": ["7.2", "7.4", "7.5", "7.6", "7.7", "7.8", "7.9", "7.10", "7.11", "7.12", "7.13", "7.14", "8.2", "8.3"] },
    { "id": 9, "tasks": ["8.4"] },
    { "id": 10, "tasks": ["8.5", "8.6", "8.7", "8.8", "8.9", "8.10"] },
    { "id": 11, "tasks": ["9"] },
    { "id": 12, "tasks": ["10.1", "10.3", "10.7"] },
    { "id": 13, "tasks": ["10.2", "10.4", "10.5", "10.6", "10.8"] },
    { "id": 14, "tasks": ["10.9"] },
    { "id": 15, "tasks": ["11.1"] },
    { "id": 16, "tasks": ["11.2", "11.3", "11.4", "11.5", "12.1", "12.2"] },
    { "id": 17, "tasks": ["11.6", "11.7", "11.8", "12.3"] },
    { "id": 18, "tasks": ["12.4"] },
    { "id": 19, "tasks": ["13"] },
    { "id": 20, "tasks": ["14.1"] },
    { "id": 21, "tasks": ["14.2", "14.4"] },
    { "id": 22, "tasks": ["14.3", "14.5", "14.6", "14.7"] },
    { "id": 23, "tasks": ["14.8", "14.9", "15.1"] },
    { "id": 24, "tasks": ["15.2", "15.3", "15.5", "15.6", "15.7"] },
    { "id": 25, "tasks": ["15.4", "15.8"] },
    { "id": 26, "tasks": ["15.9"] },
    { "id": 27, "tasks": ["16"] },
    { "id": 28, "tasks": ["17.1", "17.2", "17.3", "17.4"] },
    { "id": 29, "tasks": ["18"] },
    { "id": 30, "tasks": ["19.1", "19.2", "20.1"] },
    { "id": 31, "tasks": ["19.3", "19.5", "19.8", "19.9", "20.2"] },
    { "id": 32, "tasks": ["19.4", "19.6", "19.7", "20.3", "20.6", "20.7", "20.9", "20.10", "20.11"] },
    { "id": 33, "tasks": ["19.10", "20.4", "20.5", "20.8"] },
    { "id": 34, "tasks": ["20.12", "20.13", "20.14"] },
    { "id": 35, "tasks": ["21"] },
    { "id": 36, "tasks": ["22.1"] },
    { "id": 37, "tasks": ["22.2", "22.3"] },
    { "id": 38, "tasks": ["22.4", "22.5"] },
    { "id": 39, "tasks": ["22.6", "22.7", "22.8"] },
    { "id": 40, "tasks": ["22.9"] },
    { "id": 41, "tasks": ["22.10", "22.12"] },
    { "id": 42, "tasks": ["22.11"] },
    { "id": 43, "tasks": ["23.1"] },
    { "id": 44, "tasks": ["23.2", "23.4"] },
    { "id": 45, "tasks": ["23.3", "23.6"] },
    { "id": 46, "tasks": ["23.5", "24.1"] },
    { "id": 47, "tasks": ["24.2", "24.5"] },
    { "id": 48, "tasks": ["24.3", "24.4"] },
    { "id": 49, "tasks": ["24.6", "24.7"] },
    { "id": 50, "tasks": ["25.1"] },
    { "id": 51, "tasks": ["25.2"] },
    { "id": 52, "tasks": ["25.3"] },
    { "id": 53, "tasks": ["26.1", "27.1", "28.1", "29.1", "30.1", "31.1"] },
    { "id": 54, "tasks": ["35.1"] },
    { "id": 55, "tasks": ["35.2", "35.3", "36.1"] },
    { "id": 56, "tasks": ["36.2", "36.3", "36.4", "36.5", "37.1"] },
    { "id": 57, "tasks": ["36.6", "36.7", "37.2"] },
    { "id": 58, "tasks": ["37.3", "37.4", "37.5", "38.1"] },
    { "id": 59, "tasks": ["38.2"] },
    { "id": 60, "tasks": ["38.3"] },
    { "id": 61, "tasks": ["39.1"] },
    { "id": 62, "tasks": ["40"] },
    { "id": 63, "tasks": ["41.1"] },
    { "id": 64, "tasks": ["41.2", "41.3"] },
    { "id": 65, "tasks": ["41.4", "42.1"] },
    { "id": 66, "tasks": ["42.2"] },
    { "id": 67, "tasks": ["42.3"] },
    { "id": 68, "tasks": ["43"] },
    { "id": 69, "tasks": ["44.1"] },
    { "id": 70, "tasks": ["44.2"] },
    { "id": 71, "tasks": ["44.3", "45.1"] },
    { "id": 72, "tasks": ["45.2", "45.3"] },
    { "id": 73, "tasks": ["45.4"] },
    { "id": 74, "tasks": ["46"] },
    { "id": 75, "tasks": ["47.1"] },
    { "id": 76, "tasks": ["47.2"] },
    { "id": 77, "tasks": ["48"] },
    { "id": 78, "tasks": ["32.1"] },
    { "id": 79, "tasks": ["32.2", "32.3"] },
    { "id": 80, "tasks": ["33.1"] },
    { "id": 81, "tasks": ["33.2"] },
    { "id": 82, "tasks": ["34"] }
  ]
}
```
