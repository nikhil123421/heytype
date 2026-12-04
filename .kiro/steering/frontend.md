---
inclusion: fileMatch
fileMatchPattern: "frontend/**"
---

# Frontend conventions (RED ROOM)

## Running things (PowerShell, from `frontend/`)

Drive C: is nearly full: first `$env:TEMP='D:\hx-tmp'; $env:TMP='D:\hx-tmp'`, and call tools through node if npm fails with ENOSPC.

- Typecheck: `node node_modules/typescript/bin/tsc --noEmit`
- Unit tests: `node node_modules/vitest/vitest.mjs run --maxWorkers=2` (the default worker count times out)
- Build: `node node_modules/vite/bin/vite.js build`
- Browser tests: `node node_modules/@playwright/test/cli.js test <spec>`. Use `$env:E2E_MODE='preview'` if the user's own Vite dev server holds the lock. Never kill the user's dev servers.
- Never run Playwright while other agents edit the app: its teardown deletes all `e2e_` players.

## Visual system

- Palette tokens only: `ink`, `surface-1/2/3`, `bone`, `ash`, `blood` (fills only, **never text**), `blood-text`, `maroon`, `amber` (last 10 s of the timer and warnings only). No raw hex in components.
- Fonts: `font-display` (Butcherman) only at 32 px and above, and not for short ambiguous words; `font-serif` (Playfair) for editorial headings; `font-sans` (Inter) for UI; `font-mono` (IBM Plex Mono) for passages and numbers, with tabular numerals.
- Reuse the kit in `src/components/kit` (BrushButton, TornPanel, Stamp, IllustrationCard, CinematicHero, InkBleed, RibbonStrip) before writing new primitives.
- Photos are self-hosted under `public/images/` and credited in `ASSET_CREDITS.md`. No third-party requests of any kind.

## Accessibility (checked by tests)

- Text contrast at least 4.5:1 (3:1 for large text), measured on rendered colours.
- At most 3 flashes per second (WCAG 2.3.1). Respect reduced motion through `useMotionPresets`.
- Nothing may cover the typing passage except the curses that are defined to alter it.
- State is never shown by colour alone; every control has an accessible name.

## Copy

- Every user-facing string lives in `src/copy/strings.ts` (errors in `src/copy/errors.ts`), in the HEYTYPE voice: "the Machine", the page, keys, ink.
- `src/copy/blocklist.json` lists phrases that must never appear; `tests/unit/copy.blocklist.test.ts` enforces it.
- When copy changes, update every unit test and Playwright spec that asserts the old text.

## State and realtime

- The guest token lives in `sessionStorage` only; saved accounts use `localStorage`.
- The client predicts the typed buffer and reconciles from compact acks; on any digest mismatch, request a resync. Per-ack work must stay O(tail), never O(buffer).
