/**
 * Real-browser check of the matchmaking screens (task 27.1; Req 42, 44.18, 44.28).
 *
 * Test 1: one player searches (screenshots, server elapsed time, contrast, flash rate) and cancels.
 * Test 2: two players search, both reach the match-found screen (two photo cards, VS slash) and are
 * handed off to the Countdown without pressing anything.
 * Screenshots go to tests/e2e/screenshots/matchmaking-*.png. Third-party requests must stay empty.
 */
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import {
  ThirdPartyLog,
  checkContrast,
  measureFlashRate,
  screenshotAtViewports,
  uniqueUsername,
} from './helpers';

async function register(page: Page, username: string): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'TUNE IN' }).click();
  await page.getByLabel('Username').fill(username);
  await page.getByRole('button', { name: 'Enter the crypt' }).click();
  await expect(page.getByRole('button', { name: 'FIND MATCH' })).toBeVisible();
}

const SEARCHING = 'SUMMONING AN OPPONENT';
const FOUND = 'THE ROOM IS FULL';

test.describe('matchmaking in a real browser', () => {
  test.setTimeout(120_000);

  test('searching: ink ring, server elapsed time, cancel', async ({ browser, baseURL }) => {
    const log = new ThirdPartyLog();
    const ctx = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 800 } });
    log.attach(ctx);
    const page = await ctx.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await register(page, uniqueUsername());
    await page.getByRole('button', { name: 'FIND MATCH' }).click();

    await expect(page.getByRole('heading', { name: SEARCHING })).toBeVisible();
    await expect(page.getByTestId('ink-ring')).toBeVisible();
    const elapsed = page.getByTestId('search-elapsed');
    await expect(elapsed).toHaveText(/^\d\d:\d\d$/);
    // The value is computed from Game_Server timestamps and keeps counting.
    await expect(elapsed).not.toHaveText('00:00', { timeout: 10_000 });

    await screenshotAtViewports(page, 'matchmaking-searching');
    const contrast = await checkContrast(page);
    expect.soft(contrast.failures, 'contrast failures on the searching screen').toEqual([]);
    const flash = await measureFlashRate(page, 2000);
    expect.soft(flash.maxPerSecond, 'luminance transitions per second').toBeLessThanOrEqual(3);

    await page.getByRole('button', { name: 'CANCEL SEARCH' }).click();
    await expect(page.getByRole('button', { name: 'FIND MATCH' })).toBeVisible();
    await expect(page.getByRole('heading', { name: SEARCHING })).toHaveCount(0);

    expect(pageErrors, 'uncaught page errors').toEqual([]);
    expect(log.external, 'third-party requests').toEqual([]);
    await ctx.close();
  });

  test('two players: match found with two photo cards, then the Countdown on its own', async ({ browser, baseURL }) => {
    const logA = new ThirdPartyLog();
    const logB = new ThirdPartyLog();
    const ctxA = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 800 } });
    const ctxB = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 800 } });
    logA.attach(ctxA);
    logB.attach(ctxB);
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    const pageErrors: string[] = [];
    for (const [n, p] of [['A', a], ['B', b]] as const) p.on('pageerror', (e) => pageErrors.push(`${n}: ${e.message}`));

    const nameA = uniqueUsername();
    const nameB = uniqueUsername();
    await register(a, nameA);
    await register(b, nameB);

    await a.getByRole('button', { name: 'FIND MATCH' }).click();
    await expect(a.getByRole('heading', { name: SEARCHING })).toBeVisible();
    await b.getByRole('button', { name: 'FIND MATCH' }).click();

    // Match found: the screen lasts match_found_delay_seconds (2 s), so assert, then capture quickly.
    await expect(a.getByRole('heading', { name: FOUND })).toBeVisible({ timeout: 20_000 });
    await expect(b.getByRole('heading', { name: FOUND })).toBeVisible({ timeout: 20_000 });
    await expect(a.getByTestId('photo-card')).toHaveCount(2);
    await expect(a.getByTestId('vs-slash')).toContainText('VS');
    await expect(a.getByTestId('self-username')).toHaveText(nameA);
    await expect(a.getByTestId('opponent-username')).toHaveText(nameB);
    await expect(b.getByTestId('self-username')).toHaveText(nameB);
    await expect(b.getByTestId('opponent-username')).toHaveText(nameA);
    await screenshotAtViewports(a, 'matchmaking-found-A');
    await screenshotAtViewports(b, 'matchmaking-found-B');

    // Automatic hand-off: no Ready step, the Countdown appears by itself.
    await expect(a.getByTestId('countdown')).toBeVisible({ timeout: 20_000 });
    await expect(b.getByTestId('countdown')).toBeVisible({ timeout: 20_000 });
    await expect(a.getByRole('heading', { name: FOUND })).toHaveCount(0);
    await screenshotAtViewports(a, 'matchmaking-countdown-A');

    expect(pageErrors, 'uncaught page errors').toEqual([]);
    expect(logA.external, 'third-party requests (A)').toEqual([]);
    expect(logB.external, 'third-party requests (B)').toEqual([]);
    await ctxA.close();
    await ctxB.close();
  });
});
