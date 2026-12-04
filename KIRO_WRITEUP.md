# How Kiro was used to build HEYTYPE

HEYTYPE is a competitive multiplayer horror typing game. Players race the same passage in a timed match (now 90 seconds), curse each other with eleven powerups, earn coins and spend them in a shop. There are three ways to play: public 1 v 1 matchmaking, private rooms for 2 to 4 friends, and vs AI with an Easy, Medium or Hard bot. Players sign in with Google to keep their progress, or play as a guest and keep nothing.

The stack is a FastAPI + python-socketio game server (authoritative, in-memory rooms), a React 19 + TypeScript + Tailwind frontend, and Supabase (Postgres and Google auth), deployed on Render and Vercel.

It was built almost entirely by Kiro, in the Kiro IDE, in Autopilot mode, driven by one spec.

| Measure | Value |
|---|---|
| Spec | 46 requirements, about 496 EARS acceptance criteria, 106 glossary terms, 69 correctness properties, 246 tasks |
| Code | about 11,500 lines of Python, about 11,100 lines of TypeScript, 13 SQL migrations |
| Tests | 907 backend unit tests, 20 integration tests against the real Supabase database, 550 frontend unit tests, 13 Playwright real-browser specs, property tests in Hypothesis and fast-check |
| Kiro configuration | 1 spec, 4 steering files, 3 agent hooks (all in `.kiro/`) |
| History | 57 commits |

---

## 1. Kiro IDE

Everything was built in the **Kiro IDE**. We did not try Kiro CLI, Web or Crew, so we can't compare them.

What made the IDE work for a project this size:

- **Autopilot mode.** Kiro carried multi-step work through: edit, run the suites, read failures, fix, commit. We reviewed and redirected instead of approving each change.
- **The spec panel and task tracking.** `tasks.md` was the live plan. Kiro marked tasks in progress and complete as it worked, and `tasks.meta.json` keeps the execution history of every task run.
- **The integrated terminal.** Kiro ran pytest, Vitest, the TypeScript compiler, Vite, Playwright and the database migrations itself, and read the output. It adapted to the machine: when drive C: filled up mid-project, it moved temp files to D: and kept going.
- **Screenshots as input.** We dropped screenshots into chat. One showing "The server is unreachable" led Kiro to find three causes in a few minutes: the website pointed at the wrong port, the server didn't allow the website's address (CORS), and the running server process was older than the login code.
- **Research inside the agent, with sources.** Kiro looked things up before deciding: the WCAG 2.3.1 flash limit for the horror effects, Supabase's asymmetric JWT signing keys for Google sign-in, free hosting tiers (Render, Fly.io, Koyeb, Railway, Oracle, Cloud Run) for a WebSocket game server, and the Pexels photo license.

## 2. Spec-driven development

This was the core of how the project was built.

### How the spec was structured

We used Kiro's **requirements-first** spec workflow (`.kiro/specs/hextype-mvp/`):

1. **`requirements.md`**: user stories with EARS acceptance criteria (WHEN / IF / WHILE ... THE system SHALL ...).
   - A 106-term glossary pinned the vocabulary (`Typed_Buffer`, `Correct_Prefix`, `Counted_Keystroke`, `Activation_Request_Id`, `Loadout_Snapshot`), so every later document, test and agent used the same words.
   - An "Ambiguities and Decisions" table recorded each judgement call with its default.
2. **`design.md`**: the architecture (one queue and one worker per room, a server-authoritative keystroke pipeline in steps S1 to S11, broadcast redaction, a ledger-based economy), the schema and SQL, and **69 numbered correctness properties**, each linked to the requirements it validates.
3. **`tasks.md`**: 246 tasks in a dependency graph of execution "waves". Each task cites its requirements, and optional test tasks are marked `*`.

We reviewed and revised each document before moving on. The requirements went through several rounds of security and edge-case review (rate limits, replay idempotency, token hashing, row-level security, restart recovery) before any code existed.

### How the spec evolved

The spec was amended, never rewritten. Each amendment added requirements and tasks and marked older statements "superseded by Requirement N":

| Amendment | What changed |
|---|---|
| Req 42 | Public 1 v 1 matchmaking |
| Req 43 | Timed matches scored by net WPM, replacing first-to-finish |
| Req 44 | The "RED ROOM" 2D horror presentation, replacing a 3D direction we abandoned |
| Req 45 | A ten-powerup roster with a 4-slot loadout, replacing the original four powers |
| Req 46 | Original visual language and copy, after feedback that the UI felt copied |

For Req 45, Kiro turned loose ideas into testable rules. Blood Tax ("every typo deletes the previous two words") became an exact word-start truncation algorithm. Adrenaline Rush ("auto-corrects minor typos") became "a case mismatch or a QWERTY-adjacent key", with adjacency defined geometrically so the server can decide it deterministically. Kiro also wrote migration 0007 to convert players' existing charges to the new roster.

### How it improved the process

- **Recovery from a partial revert.** Midway, many files were reverted by accident and the project stopped building. Because the spec held the full intended behaviour, Kiro planned the repair as tasks ("22.1 Restore a green hermetic suite", "22.3 Restore migrations 0005 and 0006 under the same filenames") and rebuilt against the same contracts instead of guessing what had been there.
- **One contract across a split stack.** Socket.IO payloads (for example `match_results` with `coins_capped`, and compact keystroke acks with `buffer_length`, `tail` and a CRC-32 `buffer_digest`) were defined once in the design, so backend and frontend agents could work in parallel and still meet.
- **Traceability.** Every task names the requirements it satisfies, so "is this done?" always had a concrete answer.

### Spec vs vibe coding

Late in the project, under time pressure, we made several changes conversationally without amending the spec: the doubled economy, vs AI mode, Google sign-in, guest play, the 90-second matches and an eleventh power. Kiro built them fast, but the difference was measurable:

- With the spec, tests and contracts were updated inside each task.
- Without it, the next full run found 10 failing frontend tests and stale expectations in about a dozen backend test files (old prices, rewards and registration flow). Later, the 11-power roster left two backend tests and one leftover component out of date, and that leftover component broke the frontend typecheck, and with it the Vercel build. None of these were app bugs, but each had to be found after the fact.

Our conclusion: vibe coding is faster for small, contained changes. For anything that touches contracts shared by several components, the spec pays for itself. That lesson is what the steering files and hooks below now enforce.

## 3. Steering

We added four steering files in `.kiro/steering/`, each scoped so it loads only when relevant:

| File | Inclusion | What it holds |
|---|---|---|
| `product.md` | always | What HEYTYPE is, the fixed stack, and eight hard rules: the server is authoritative; no fake data; never print secrets; guests never touch the database; one game-server process; never edit an applied migration; never touch real players in tests; never hardcode the roster size or match length |
| `backend.md` | `fileMatch: backend/**` | The exact commands (including clearing database variables before tests so they can't hit the real database), the layer rules, the keystroke pipeline invariants and the property-test naming convention |
| `frontend.md` | `fileMatch: frontend/**` | Palette tokens (blood is never a text colour), font rules, the kit components, accessibility rules that the tests enforce, the copy module and blocklist, and how to run tools on this machine |
| `deploy.md` | manual | What goes on Render vs Vercel, and the CORS and build-time `VITE_` rules |

Before steering, these rules were repeated by hand in nearly every task prompt we wrote for sub-agents. Steering made them automatic. Kiro injected the matching files as soon as it touched `backend/` and `frontend/`.

**The strategy that made the biggest difference: scope by file pattern and keep always-on files small.** Our first `product.md` pulled in the whole requirements document with a `#[[file:...]]` reference. Kiro injected it on every turn, and the 204 KB file was truncated. We changed it to point at the spec by path. A large reference document belongs in a `fileMatch` or manual steering file, not an always-on one.

We also learned to steer away from hardcoded facts. The first `product.md` said "120 seconds" and "ten powerups", and both had changed by the time we checked. It now tells Kiro to read `POWERS` and `GameConfig` instead.

## 4. Agent hooks

Three hooks in `.kiro/hooks/`. Each runs a small script in `scripts/kiro/`:

| Hook | Trigger | What it does |
|---|---|---|
| **Check after task** | PostTaskExec | Runs the backend hermetic suite and the frontend typecheck after every spec task, and prints PASS or the failing tests and type errors |
| **Confirm secret-file edits** | PreToolUse on `fs_write`, `str_replace`, `fs_append` | If a write targets a `.env` file (never `.env.example`), returns `permissionDecision: "ask"` so the user confirms before secrets change |
| **Copy blocklist on save** | PostFileSave on `frontend/src/copy/` | Runs the blocklist test, which fails if any user-facing string contains a banned phrase (old screen names and lines that echoed the reference sites) |

These automate the three checks we had been doing by hand: "run the tests after each task", "be careful with `.env`" (Kiro edited it to fix CORS during this project, and printed only set/empty flags), and "don't let copied phrases creep back in".

**The quality gate caught real problems the first time it ran.** Between sessions, the roster had grown to 11 powers and matches had changed to 90 seconds, in commits made outside the spec. The gate reported:

- Two backend tests still assumed exactly ten powers.
- A leftover `JumpscareOverlay.tsx` still referenced two powers that had been removed. That broke `tsc`, so the Vercel build (`tsc && vite build`) would have failed on deploy.
- The keystroke benchmark took 2.3 s against a 1 s budget. Profiling showed this was not a slowdown in the game: the first keystroke triggered a delayed import of the config module, and `pydantic_settings` takes 1.4 s to import on this machine. The benchmark now loads its modules before starting the timer, which measures steady-state per-keystroke cost.

After the fixes, the gate reports `907 passed` and a clean typecheck. All three scripts were tested directly: the guard returns "ask" for `.env`, and nothing for normal files or `.env.example`.

## 5. Sub-agents

We didn't create custom agents. We relied heavily on Kiro's **built-in sub-agents**, with the main agent acting as orchestrator:

- **Spec task execution.** Each spec task went to a sub-agent bound to that exact task (task id plus `tasks.md` path). The orchestrator marked it in progress, gave it the context it needed (contracts, constraints, known flaky tests), reviewed the result and committed. One early run that tried to do too much timed out after an hour, so after that we kept each dispatch to one task.
- **Parallel work with file-ownership rules.** Independent tasks ran at the same time with explicit rules about which files each agent owned. For example, five screen redesigns ran in parallel. Each agent could edit only its own page and tests, and was forbidden from running Playwright, because its teardown deletes every test player and would have broken the others. Backend and frontend halves of a feature also ran in parallel against one written contract.
- **Requirements workflow agent.** Spec amendments (Req 45 and 46) went to the requirements-first workflow agent, which updated all three documents and validated their format.
- **General task execution** for cross-cutting work such as full test passes.

The effect: one person could run what amounted to a small team, and the ownership rules kept the agents from overwriting each other.

## 6. Property-based testing

The design defines **69 correctness properties**, each a universally quantified statement tied to requirements, for example:

- Property 22: keystroke rejection follows a fixed precedence and never changes state on an early failure.
- Property 35: a coin balance never goes negative under any purchase sequence.
- Property 46: client reconciliation always converges to the server's authoritative buffer.
- Property 66: Blood Tax truncation never grows the buffer and never goes below zero.

Each property has a matching test task (60 in total), most marked optional so the MVP could move fast. Implemented property tests:

| Property | Library | What it generates and checks |
|---|---|---|
| 46: reconciliation converges | fast-check | Random predicted and server buffers; the client always ends at the server's buffer |
| 47: sequence numbers never reused | fast-check | Random ack and rejection orders; no Sequence_Number is ever sent twice |
| 34 and 35: purchases | Hypothesis | Up to 40 random purchases per run, including invalid powers, quantities of -2 to 12, booleans posing as numbers, and replayed or conflicting Purchase_Ids. The balance never goes negative and always equals the start minus what was actually bought; rejections change nothing; identical replays charge nothing; conflicting reuse is refused |
| 66: Blood Tax | Hypothesis | Random buffers of letters, spaces and phantom placeholders. The new length stays between 0 and the old length, always lands on a word start, always removes the word being typed, and never grows when applied again |
| 67: Adrenaline Rush | Hypothesis | Random key and expected-key pairs. A correction happens exactly when the keys differ only by case or are QWERTY-adjacent; adjacency is symmetric, never reflexive, and ignores case |

The Hypothesis tests run several hundred examples per property in about 17 seconds. They passed first time and found no bugs. Our honest assessment: their value here is regression protection for the rules most likely to break silently. Purchases involve money, and the new curses rewrite the player's buffer on the server.

Earlier backend property tests with Hypothesis ran before the partial revert (Hypothesis's example database, with 97 entries, is still in `backend/.hypothesis`), but the files were lost and only these were re-added. Even untested, the properties shaped the code: they were the precise statements Kiro implemented against.

## 7. MCP and Kiro powers

We didn't configure MCP servers or install powers. Kiro's built-in tools covered what we needed:

- Web search and fetch for research.
- The terminal for every tool we used.
- Direct calls to public endpoints, for example querying Supabase's auth settings and JWKS endpoint to confirm that the publishable key worked, that the signing key was ES256, and that the Google provider was not yet switched on. That last finding explained why sign-in wasn't working.

## 8. Verification beyond unit tests

Kiro verified behaviour in real environments, not just with mocks:

- **Real-database integration tests.** Twenty tests run against the real Supabase database, including full Socket.IO game flows (register, buy, ready, countdown, race, results, payout), and clean up every `e2e_` test player afterwards.
- **Real-browser Playwright specs.** Kiro built a harness that starts the backend and frontend on free ports with test-only config overrides (shorter matches, cheap powerups), then plays matches with two or three browser contexts. It checks text contrast of at least 4.5:1 on rendered colours, at most 3 flashes per second (WCAG 2.3.1), that nothing covers the typing area, and that the browser makes no third-party requests.
- **Safe database changes.** For migrations 0007 to 0009 on the live database, Kiro wrote a backup script, exported the affected rows, applied the migration, and verified row counts. It never printed the connection string.

Bugs this verification caught, all fixed:

- A late matchmaking acknowledgement, arriving after `match_found`, wiped the room and skipped the match-found screen.
- The Iron Will "Ward up" cue stayed visible after the ward had already blocked a curse.
- A Ward-blocked cast set an invalid powerup cooldown, because the acknowledgement carries no start time.
- Disabled powerup cards at 70% opacity fell to 4.1:1 contrast, below the 4.5:1 minimum.
- A transparent placeholder line in the landing page's race preview failed the contrast check.
- Corrupted characters (U+FFFD) from a parallel edit broke the results screen.
- Keystroke reconciliation copied arrays on every acknowledgement (O(n)). Kiro rewrote it as an in-place CRC prefix stack (O(tail)). On the backend, a shared-buffer view with a linked CRC stack cut the keystroke benchmark from 1.1 s to 0.41 s.

## 9. What we'd do differently

1. **Set up steering and hooks on day one.** We added them late. The post-task gate would have caught every stale test and the broken build the moment they appeared.
2. **Keep every feature in the spec**, including late ones. The conversational changes were the ones that needed the most repair.
3. **Make the core property tests required, not optional**, for the typing pipeline and the economy.
