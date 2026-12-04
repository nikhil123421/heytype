/**
 * A full two-player session through the real UI against the real backend (task 33.1;
 * Req 43.5, 43.12, 43.23, 44.28, 45.6, 45.13).
 *
 * Two browser contexts, test configuration overrides (90 s Match, cheap Powers):
 *  1. username entry, both buy SHADOW_FLICKER (Offensive_Power) and IRON_WILL (Self_Power) in the ARMORY;
 *  2. FIND MATCH (public matchmaking) -> match found -> countdown -> both type -> deadline -> results
 *     with a Winner. Public matches skip the Lobby, so the server's default Loadout applies (checked);
 *  3. Rematch returns the room to the Lobby; both pick a Loadout, ready up -> countdown -> A casts the
 *     Offensive_Power on B (Alt+1), B casts the Self_Power (Alt+2) -> deadline -> results with a Winner;
 *  4. Find new match (A searches, B goes back to the start screen, A cancels).
 * Server-visible results are read with the session token from the page through the HTTP API
 * (/api/stats, /api/matches, /api/inventory); the token is only sent as a header and never logged.
 */
import { mkdirSync } from 'node:fs';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { SCREENSHOT_DIR, ThirdPartyLog, screenshotAtViewports } from './helpers';
import { buyPowers, pickLoadout, sessionToken, typeSome } from './flows';
import { signInSaved } from './savedPlayer';

interface MatchEntry {
  match_id: string;
  placement: number;
  wpm: number | null;
  accuracy: number | null;
  player_count: number;
  coins_granted: number;
  result: string;
}
interface Stats {
  matches_played: number;
  wins: number;
  total_coins_earned: number;
}

const OFFENSIVE = 'SHADOW_FLICKER';
const SELF = 'IRON_WILL';

async function api<T>(page: Page, route: string): Promise<T> {
  const base = process.env.E2E_API_URL;
  if (!base) throw new Error('E2E_API_URL is not set');
  const token = await sessionToken(page);
  const res = await page.request.get(`${base}${route}`, { headers: { Authorization: `Bearer ${token}` } });
  expect(res.status(), `GET ${route}`).toBe(200);
  return (await res.json()) as T;
}

async function newPlayer(browser: Browser, baseURL: string, log: ThirdPartyLog): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } });
  log.attach(ctx);
  return { ctx, page: await ctx.newPage() };
}

/** Both pages type (A more than B so A is the Winner) until the server closes the Match. */
async function playToDeadline(a: Page, b: Page, aChars: number, bChars: number): Promise<void> {
  await expect(a.getByTestId('countdown')).toBeHidden({ timeout: 20_000 });
  await expect(a.getByTestId('app-shell')).toHaveAttribute('data-racing', 'true');
  await expect(b.getByTestId('app-shell')).toHaveAttribute('data-racing', 'true');
  await typeSome(a, aChars);
  await typeSome(b, bChars);
  await expect(a.getByTestId('local-chars')).not.toHaveText('0');
  await expect(b.getByTestId('local-chars')).not.toHaveText('0');
}

async function expectResults(a: Page, b: Page, usernameA: string): Promise<void> {
  await expect(a.getByRole('heading', { name: 'Page closed' })).toBeVisible({ timeout: 150_000 });
  await expect(b.getByRole('heading', { name: 'Page closed' })).toBeVisible({ timeout: 30_000 });
  for (const page of [a, b]) {
    await expect(page.getByTestId('winner-announcement')).toBeVisible();
    await expect(page.getByTestId('winner-announcement').getByTestId('stamp')).toHaveText('WINNER');
    await expect(page.getByTestId('winner-name')).toHaveText(usernameA);
    await expect(page.getByTestId('no-winner')).toHaveCount(0);
    await expect(page.getByRole('table', { name: 'Match results' }).locator('tbody tr')).toHaveCount(2);
    await expect(page.getByTestId('match-duration')).toBeVisible();
  }
}

test('full session: find match, play, results, rematch with a Loadout and powers, find new match', async ({ browser, baseURL }) => {
  test.setTimeout(480_000);
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const logA = new ThirdPartyLog();
  const logB = new ThirdPartyLog();
  const { ctx: ctxA, page: a } = await newPlayer(browser, baseURL!, logA);
  const { ctx: ctxB, page: b } = await newPlayer(browser, baseURL!, logB);
  const pageErrors: string[] = [];
  for (const [n, p] of [['A', a], ['B', b]] as const) p.on('pageerror', (e) => pageErrors.push(`${n}: ${e.message}`));

  try {
    // 1. Username entry and purchases.
    // Saved players: a guest has no stored history, and this spec checks /api/matches and /api/stats.
    const usernameA = (await signInSaved(ctxA, a)).username;
    const usernameB = (await signInSaved(ctxB, b)).username;
    for (const page of [a, b]) await buyPowers(page, [OFFENSIVE, SELF]);
    await expect(a.getByRole('button', { name: 'FIND MATCH' })).toBeVisible();

    // 2. Public matchmaking: A searches first, then B; both are paired.
    await a.getByRole('button', { name: 'FIND MATCH' }).click();
    await expect(a.getByRole('heading', { name: 'THE MACHINE IS LISTENING' })).toBeVisible();
    await b.getByRole('button', { name: 'FIND MATCH' }).click();
    await expect(a.getByRole('heading', { name: 'TWO SEATS, ONE PAGE' })).toBeVisible({ timeout: 20_000 });
    await expect(b.getByRole('heading', { name: 'TWO SEATS, ONE PAGE' })).toBeVisible({ timeout: 20_000 });
    await expect(a.getByTestId('self-username')).toHaveText(usernameA);
    await expect(a.getByTestId('opponent-username')).toHaveText(usernameB);
    await expect(b.getByTestId('self-username')).toHaveText(usernameB);
    await expect(b.getByTestId('opponent-username')).toHaveText(usernameA);
    await screenshotAtViewports(a, 'full-match-found-A');

    // Countdown starts on its own (no ready check), then racing.
    await expect(a.getByTestId('countdown')).toBeVisible({ timeout: 20_000 });
    await expect(b.getByTestId('countdown')).toBeVisible({ timeout: 20_000 });
    await playToDeadline(a, b, 36, 12);
    // A public match skips the Lobby, so nobody picked a Loadout: the server falls back to the owned
    // Powers in roster order (Req 45.9), here SHADOW_FLICKER then IRON_WILL.
    await expect(a.getByTestId(`power-${OFFENSIVE}`)).toContainText('Alt+1');
    await expect(a.getByTestId(`power-${SELF}`)).toContainText('Alt+2');

    // Deadline -> results with a Winner (A typed more).
    await expectResults(a, b, usernameA);

    // Server-visible results of match 1 (the results screen returns to the Lobby after 30 s, so be quick).
    await expect.poll(async () => (await api<{ matches: MatchEntry[] }>(a, '/api/matches?limit=20')).matches.length, { timeout: 20_000 }).toBe(1);
    const matchesA = (await api<{ matches: MatchEntry[] }>(a, '/api/matches?limit=20')).matches;
    const matchesB = (await api<{ matches: MatchEntry[] }>(b, '/api/matches?limit=20')).matches;
    expect(matchesA[0].placement).toBe(1);
    expect(matchesB[0].placement).toBe(2);
    expect(matchesA[0].match_id).toBe(matchesB[0].match_id);
    expect(matchesA[0].player_count).toBe(2);
    // The coins on screen come from the same ledger.
    await expect(a.getByTestId('own-coins')).toHaveText(String(matchesA[0].coins_granted), { timeout: 15_000 });

    // 3. Rematch: the room returns to the Lobby for both.
    await a.getByRole('button', { name: 'Rematch' }).click();
    await expect(a.getByRole('heading', { name: 'READY THE KEYS' })).toBeVisible({ timeout: 20_000 });
    const statsA1 = await api<Stats>(a, '/api/stats');
    const statsB1 = await api<Stats>(b, '/api/stats');
    expect([statsA1.matches_played, statsA1.wins]).toEqual([1, 1]);
    expect([statsB1.matches_played, statsB1.wins]).toEqual([1, 0]);
    await expect(b.getByRole('heading', { name: 'READY THE KEYS' })).toBeVisible({ timeout: 20_000 });
    await expect(a.getByRole('region', { name: 'Loadout' })).toBeVisible();
    await expect(a.getByTestId('loadout-count')).toContainText('0 of 4 chosen');

    // Pick the Loadout (Alt+1 offensive, Alt+2 self), then ready.
    await pickLoadout(a, [OFFENSIVE, SELF]);
    await pickLoadout(b, [OFFENSIVE, SELF]);
    await screenshotAtViewports(a, 'full-match-lobby-loadout-A', { fullPage: true });
    await a.getByRole('switch').click();
    await b.getByRole('switch').click();
    await expect(a.getByTestId('countdown')).toBeVisible({ timeout: 20_000 });
    await playToDeadline(a, b, 24, 8);

    // One Offensive_Power (A on B) and one Self_Power (B on itself).
    await expect(a.getByTestId(`power-${OFFENSIVE}`)).toContainText('Alt+1');
    await expect(b.getByTestId(`power-${SELF}`)).toContainText('Alt+2');
    await expect(a.getByTestId(`power-${OFFENSIVE}`)).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
    await a.keyboard.press('Alt+1');
    await expect(b.getByTestId(`state-cue-${OFFENSIVE}`)).toHaveText('Shadow', { timeout: 10_000 });
    await expect(a.getByTestId(`charges-${OFFENSIVE}`)).toHaveText('×0', { timeout: 10_000 });
    await expect(b.getByTestId(`power-${SELF}`)).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
    await b.keyboard.press('Alt+2');
    await expect(b.getByTestId(`state-cue-${SELF}`)).toHaveText('Ward up', { timeout: 10_000 });
    await expect(b.getByTestId(`charges-${SELF}`)).toHaveText('×0', { timeout: 10_000 });
    await screenshotAtViewports(b, 'full-match-powers-B');
    await typeSome(a, 8);

    // Deadline -> results with a Winner.
    await expectResults(a, b, usernameA);
    await screenshotAtViewports(b, 'full-match-results-2-B', { fullPage: true });

    // 4. Find new match from the results screen (before the 30 s return to the Lobby): B searches alone.
    await b.getByRole('button', { name: 'Find new match' }).click();
    await expect(b.getByRole('heading', { name: 'THE MACHINE IS LISTENING' })).toBeVisible({ timeout: 20_000 });

    // Server-visible: two matches, charges spent exactly once each.
    await expect.poll(async () => (await api<{ matches: MatchEntry[] }>(a, '/api/matches?limit=20')).matches.length, { timeout: 20_000 }).toBe(2);
    expect((await api<Stats>(a, '/api/stats')).matches_played).toBe(2);
    expect((await api<Stats>(b, '/api/stats')).matches_played).toBe(2);
    expect((await api<Stats>(a, '/api/stats')).wins).toBe(2);
    const invA = (await api<{ inventory: Record<string, number> }>(a, '/api/inventory')).inventory;
    const invB = (await api<{ inventory: Record<string, number> }>(b, '/api/inventory')).inventory;
    expect([invA[OFFENSIVE], invA[SELF]]).toEqual([0, 1]);
    expect([invB[OFFENSIVE], invB[SELF]]).toEqual([1, 0]);
    // The ARCHIVE shows both races.
    await a.getByRole('button', { name: 'Back to start' }).click();
    await a.getByRole('button', { name: 'ARCHIVE', exact: true }).click();
    await expect(a.getByTestId('case-file')).toHaveCount(2, { timeout: 20_000 });

    await b.getByRole('button', { name: 'CANCEL SEARCH' }).click();
    await expect(b.getByRole('button', { name: 'FIND MATCH' })).toBeVisible();

    expect(pageErrors, 'uncaught page errors').toEqual([]);
    expect(logA.external, 'third-party requests (A)').toEqual([]);
    expect(logB.external, 'third-party requests (B)').toEqual([]);
    expect(logA.rasterImages, 'raster image requests (A)').toEqual([]);
    expect(logB.rasterImages, 'raster image requests (B)').toEqual([]);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});
