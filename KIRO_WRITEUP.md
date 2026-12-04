# How Kiro was used to build HEYTYPE

HEYTYPE is a competitive multiplayer horror typing game. Players race the same passage for 120 seconds, curse each other with ten powerups, earn coins and spend them in a shop. It runs as a FastAPI + python-socketio game server (authoritative, in-memory rooms), a React 19 + TypeScript + Tailwind frontend, and Supabase Postgres, deployed on Render and Vercel.

It was built almost entirely by Kiro, in the Kiro IDE, in Autopilot mode, over a single long-running project, driven by one spec.

| Measure | Value |
|---|---|
| Spec | 46 requirements, ~496 EARS acceptance criteria, 106 glossary terms, 69 correctness properties, 246 tasks |
| Code | ~11,500 lines Python (backend), ~11,100 lines TypeScript (frontend), 11 SQL migrations |
| Tests | 890 backend unit tests, 20 integration tests against the real Supabase database, 550 frontend unit tests, 13 Playwright real-browser specs, fast-check property tests |
| History | 51 commits, one per task or task group |

---

## 1. Kiro IDE (and the other Kiro apps)

Everything was built in the **Kiro IDE**. We did not use Kiro CLI, Web or Crew, so we can't compare them.

What made the IDE work for a project this size:

- **Autopilot mode.** Kiro executed multi-step work end to end: edit, run the test suites, read failures, fix, commit. We reviewed and redirected rather than approving each change.
- **The spec panel and task tracking.** `tasks.md` was the live plan. Kiro marked tasks in progress and completed as it worked, and `tasks.meta.json` recorded the execution history of every task run.
- **The integrated terminal.** Kiro ran pytest, Vitest, the TypeScript compiler, Vite builds, Playwright and database migrations itself, and read the output. It adapted to the environment: when drive C: filled up mid-project, it redirected temp files to D: and kept going.
- **Context from the editor.** Screenshots dropped into chat drove UI fixes (for example, a "server is unreachable" screenshot led Kiro to find three causes: a wrong port in `frontend/.env`, a missing CORS origin, and a stale server process started before the auth code existed).
- **Web search inside the agent.** Kiro researched before deciding, with sources: WCAG 2.3.1 flash limits for the horror effects, Supabase asymmetric JWT signing keys (JWKS) for Google sign-in, Render vs Fly.io vs Koyeb vs Railway free tiers for hosting, and the Pexels license for photography.

## 2. Spec-driven development

This was the core of how the project was built.

### How the spec was structured

We used Kiro's **requirements-first** spec workflow (`.kiro/specs/hextype-mvp/`):

1. **`requirements.md`**: user stories with EARS-style acceptance criteria (WHEN / IF / WHILE ... THE system SHALL ...). A 106-term glossary pinned down vocabulary such as `Typed_Buffer`, `Correct_Prefix`, `Counted_Keystroke`, `Activation_Request_Id` and `Loadout_Snapshot`, so every later document and test used the same terms. An explicit "Ambiguities and Decisions" table recorded each judgement call.
2. **`design.md`**: the architecture (per-Room queue and a single worker per Room, server-authoritative typing pipeline steps S1 to S11, broadcast redaction, ledger-based economy), the database schema and SQL, and **69 numbered correctness properties**, each linked back to the requirements it validates.
3. **`tasks.md`**: 246 tasks in a dependency graph of execution "waves", each task citing its requirements, with optional test tasks marked `*`.

We reviewed and revised each document before moving to the next. The requirements went through several rounds of security and edge-case review (rate limits, replay idempotency, token hashing, row-level security, restart recovery) before any code existed.

### How the spec evolved

The spec was amended, not rewritten, as the product changed. Each amendment added requirements and tasks and marked older statements "superseded by Requirement N":

| Amendment | What changed |
|---|---|
| Req 42 | Public 1 v 1 matchmaking ("they click find match") |
| Req 43 | Timed 120-second matches scored by net WPM, replacing first-to-finish |
| Req 44 | The "RED ROOM" 2D horror presentation, replacing a 3D direction we abandoned |
| Req 45 | A ten-powerup roster with a 4-slot loadout, replacing the original four powers |
| Req 46 | An original visual language and copy, after feedback that the UI felt copied |

For Req 45, Kiro wrote the exact mechanics as testable criteria (for example Blood Tax as a precise word-start truncation algorithm, Adrenaline Rush with a geometric definition of "QWERTY-adjacent" so the server can decide it deterministically), and wrote migration 0007 to convert players' existing charges.

### How it improved the process

- **Recovery from a partial revert.** Midway, many files were reverted by accident and the project stopped building. Because the spec held the full intended behaviour, Kiro could plan the repair as tasks ("22.1 Restore a green hermetic suite", "22.3 Restore migrations 0005 and 0006 under the same filenames") and rebuild against the same contracts, instead of reverse-engineering what had been there.
- **Consistent contracts across a split stack.** Socket.IO payloads (for example `match_results` with `coins_capped`, compact keystroke acks with `buffer_length`, `tail` and a CRC-32 `buffer_digest`) were defined once in the design, so the backend and frontend agents could work in parallel and still meet.
- **Traceability.** Every task names the requirements it satisfies, so "is this done?" had a concrete answer.

### Spec vs vibe coding

Late in the project, under time pressure, we made several changes conversationally without amending the spec: the doubled economy, vs AI mode with an Easy/Medium/Hard bot, Google sign-in and unsaved guest play. Kiro built them quickly, but the difference showed:

- With the spec, tests and contracts were updated as part of each task.
- Without it, the next full test run found 10 failing frontend tests and stale expectations in about a dozen backend test files (old prices, old reward values, the old registration flow). None were app bugs, but each had to be found and fixed after the fact.

Our conclusion: vibe coding is faster for small, well-understood changes. For anything that touches contracts shared by several components, the spec pays for itself.

## 3. Agents and sub-agents

We didn't create custom agents. We relied heavily on Kiro's **built-in sub-agents**, with the main Kiro agent acting as orchestrator:

- **Spec task execution.** Each spec task was dispatched to a sub-agent bound to that exact task (task id plus `tasks.md` path). The orchestrator marked it in progress, gave it the context it needed (contracts, constraints, known flaky tests), reviewed the result and committed. This kept each run small: one early run that tried to do too much timed out after an hour, after which we kept every dispatch to one task.
- **Parallel work with file-ownership rules.** Independent tasks ran at the same time with explicit rules about which files each agent owned. Examples: five screen redesigns in parallel (each agent allowed to edit only its own page and tests, and forbidden from running Playwright because its teardown would delete the other agents' test players), and backend and frontend halves of a feature in parallel against one written contract.
- **Requirements workflow agent.** Spec amendments (Req 45 and 46) were delegated to the requirements-first workflow agent, which updated all three documents and validated their format.
- **General task execution and context gathering** for cross-cutting work such as end-to-end test passes and investigations.

Effect on the build: parallel sub-agents let one person run what amounted to a small team. Ownership rules prevented them from overwriting each other's work.

## 4. Property-based testing

The design defines **69 correctness properties**, each a universally quantified statement linked to requirements. Examples:

- Property 17: the typed buffer never exceeds the passage length, and the append rules are exact.
- Property 22: keystroke rejection follows a fixed precedence and never mutates state on an early failure.
- Property 35: a coin balance never goes negative under concurrent purchases.
- Property 46: client reconciliation always converges to the server's authoritative buffer.
- Property 61: compact reconciliation (length, tail and digest) converges.
- Property 66: Blood Tax truncation never grows the buffer and never goes below zero.

Each property has a matching test task (60 in total), most marked optional so the MVP could move fast.

What ended up in the repo: **fast-check** property tests on the frontend for Property 46 (reconciliation convergence) and Property 47 (sequence numbers are never reused). These protect the trickiest client logic, the predicted-versus-authoritative typing buffer, where the server can apply curses such as Double Tap, Phantom Fingers or Blood Tax that the client did not predict. Backend property tests with Hypothesis ran earlier in the project (Hypothesis's example database, with 97 entries, is still in `backend/.hypothesis`). The test files appear to have been lost in the partial revert, and they were not re-added.

Even where tests weren't written, the properties shaped the implementation: they were the precise statements Kiro coded against, and the unit tests check them with concrete examples.

Honest assessment: the properties were the most valuable part of the design, but we did not keep enough property tests to say they caught bugs that unit tests missed. In this project, most real bugs were caught by the real-browser tests (section 6).

## 5. Steering, hooks, MCP and powers

We didn't use these. Instead:

- **Steering.** Project rules lived in the spec and in each task prompt rather than in `.kiro/steering`: the fixed stack (no Node backend, no Redis, no 3D), "the backend is authoritative, no fake data", the exact commands to run tests, and the rule never to print secrets. Repeating them per prompt worked but cost effort. A steering file would have applied them automatically, and is the first thing we would add next time.
- **Agent hooks.** None configured. The workflows we repeated by hand were obvious candidates: run the hermetic tests and typecheck when a task completes (PostTaskExec), and commit after each task.
- **MCP.** No MCP servers were configured. Kiro's built-in web search, web fetch and terminal access covered the research and tooling we needed (for example, querying Supabase's public auth settings and JWKS endpoints directly to verify the Google provider configuration).
- **Kiro powers.** None installed.

## 6. Verification beyond unit tests

Kiro verified behaviour in real environments, not just with mocks:

- **Real-database integration tests.** Twenty integration tests run against the real Supabase database, including full Socket.IO game flows (register, buy, ready, countdown, race, results, payout), and clean up every `e2e_` test player afterwards.
- **Real-browser Playwright specs.** Kiro built a harness that starts the backend and frontend on free ports with test-only config overrides (shorter matches, cheap powerups), then plays matches with two or three browser contexts. It checks contrast at 4.5:1 or better on rendered colours, a flash rate of 3 per second or less (WCAG 2.3.1), that nothing overlaps the typing area, and that the browser makes no third-party requests.
- **Safe database changes.** Before each migration on the live database (0007 to 0009), Kiro wrote a backup script, exported the affected rows, applied the migration, and verified row counts. It never printed the connection string.

Bugs this verification caught, all fixed:

- A late matchmaking acknowledgement arriving after `match_found` wiped the room and skipped the match-found screen.
- The Iron Will "Ward up" cue stayed visible after the ward had blocked a curse.
- A Ward-blocked cast produced an invalid powerup cooldown, because the acknowledgement has no start time.
- Disabled powerup cards at 70% opacity fell to 4.1:1 contrast, below the 4.5:1 minimum.
- Corrupted characters (U+FFFD) introduced by a parallel edit broke the results screen.
- Keystroke reconciliation sliced arrays on every acknowledgement (O(n)). Kiro rewrote it as an in-place CRC prefix stack (O(tail)). On the backend, a shared-buffer view with a cons-chain CRC stack cut the keystroke benchmark from 1.1 s to 0.41 s.

## 7. What we'd do differently

1. Put the project rules in **steering files** from day one, instead of repeating them in prompts.
2. Add **hooks** to run the hermetic tests and typecheck after every task, so stale tests surface immediately.
3. Keep **every late feature in the spec**. The vibe-coded features were the ones that needed the most test repair.
4. Make the core **property tests** non-optional, especially for the typing pipeline and economy.
