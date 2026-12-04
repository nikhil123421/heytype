/**
 * Real-browser check of the Archive and the Profile typist poster
 * (task 31.1; Req 43.18, 44.23, 44.24, 44.13, 44.28).
 *
 * A new player sees the themed empty archive, the profile poster and the sign-out confirmation.
 * A second test plays a private-room Match with two real browser contexts and checks the archive
 * afterwards. Every state is screenshotted at 1280x800 and 1024x768, checked for contrast and flash
 * rate, and the third-party request log must stay empty.
 */
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import {
  SCREENSHOT_DIR,
  ThirdPartyLog,
  checkContrast,
  measureFlashRate,
  screenshotAtViewports,
} from './helpers';
import { sessionToken, startPrivateMatch, typeSome } from './flows';
import { signInSaved } from './savedPlayer';

const POWERS = [
  'PHANTOM_FINGERS',
  'SHADOW_FLICKER',
  'SUDDEN_SHIFT',
  'DOUBLE_TAP_CURSE',
  'MIRROR_CURSE',
  'BACKSPACE_BAN',
  'EXORCISM',
  'IRON_WILL',
  'BLOOD_TAX',
  'ADRENALINE_RUSH',
];

async function capture(page: Page, name: string): Promise<void> {
  // Let the reveal and stamp animations finish before capturing.
  await page.waitForTimeout(800);
  await screenshotAtViewports(page, name, { fullPage: true });
  const contrast = await checkContrast(page);
  const flash = await measureFlashRate(page, 1500);
  expect.soft(contrast.failures, `contrast failures in ${name}`).toEqual([]);
  expect.soft(flash.maxPerSecond, `luminance transitions per second in ${name}`).toBeLessThanOrEqual(3);
}

test.describe('archive and profile in a real browser', () => {
  test.setTimeout(120_000);

  test('new player: empty archive, typist poster, sign-out confirmation', async ({ page, context, thirdParty }) => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.setViewportSize({ width: 1280, height: 800 });
    // A saved player: guests have no archive (guest.spec.ts covers their Google prompt).
    const { username } = await signInSaved(context, page);

    // Archive: pinned stats at zero, themed empty state, no trend and no history table.
    await page.getByRole('button', { name: 'ARCHIVE', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'ARCHIVE' })).toBeVisible();
    await expect(page.getByLabel('Lifetime statistics')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('archive-empty')).toBeVisible();
    await expect(page.getByTestId('archive-empty')).toContainText('BLANK PAGE');
    await expect(page.getByTestId('archive-empty')).toContainText('No races yet');
    await expect(page.getByTestId('archive-empty').getByTestId('illustration-card').locator('img')).toBeVisible();
    await expect(page.getByRole('table', { name: 'Match history' })).toHaveCount(0);
    await expect(page.getByTestId('wpm-trend')).toHaveCount(0);
    await capture(page, 'archive-empty');

    // Profile: the poster shows the real Username and balance, and the four Inventory rows.
    await page.getByRole('button', { name: 'PROFILE', exact: true }).click();
    await expect(page.getByTestId('typist-poster')).toBeVisible();
    await expect(page.getByTestId('profile-username')).toHaveText(username);
    await expect(page.getByTestId('profile-balance')).toHaveText(/^\d+$/);
    await expect(page.getByTestId('typist-poster').getByTestId('illustration-card')).toHaveCount(1);
    await expect(page.getByTestId('typist-poster').locator('[data-testid="illustration-card"] img')).toBeVisible();
    for (const power of POWERS) {
      await expect(page.getByTestId(`charges-${power}`)).toHaveText('0');
    }
    await expect(page.locator('[data-testid^="charges-"]')).toHaveCount(POWERS.length);
    for (const removed of ['FLIP_CURSE', 'FOG_OF_FEAR']) await expect(page.getByTestId(`charges-${removed}`)).toHaveCount(0);
    await capture(page, 'profile-poster');

    // Sign-out asks first; Stay keeps the session.
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('cannot be recovered');
    await capture(page, 'profile-signout-confirm');
    await dialog.getByRole('button', { name: 'Stay' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('profile-username')).toHaveText(username);

    // Confirming returns to username entry.
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.getByRole('button', { name: /sign out and forget me/i }).click();
    await expect(page.getByRole('button', { name: 'Play as guest' })).toBeVisible();

    expect(pageErrors, 'uncaught page errors').toEqual([]);
    expect(thirdParty.external, 'third-party requests').toEqual([]);
    expect(thirdParty.images.filter((u) => !u.startsWith(new URL(page.url()).origin)), 'image requests to other origins').toEqual([]);
    expect(thirdParty.rasterImages, 'raster image requests').toEqual([]);
  });

  test('archive after a played match lists the race', async ({ browser, baseURL }) => {
    test.setTimeout(300_000);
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
    try {
      await signInSaved(ctxA, a);
      await signInSaved(ctxB, b);
      await startPrivateMatch(a, b);
      await expect(a.getByTestId('countdown')).toBeHidden({ timeout: 15_000 });
      await typeSome(a, 40);
      await expect(a.getByRole('heading', { name: 'Page closed' })).toBeVisible({ timeout: 150_000 });
      // The Match is stored a moment after the results appear; wait for it so the Archive's first fetch sees it.
      const token = await sessionToken(a);
      await expect
        .poll(async () => {
          const res = await a.request.get(`${process.env.E2E_API_URL}/api/matches?limit=20`, { headers: { Authorization: `Bearer ${token}` } });
          return ((await res.json()) as { matches: unknown[] }).matches.length;
        }, { timeout: 30_000 })
        .toBe(1);
      await a.getByRole('button', { name: 'Back to start' }).click();
      await a.getByRole('button', { name: 'ARCHIVE', exact: true }).click();
      await expect(a.getByRole('table', { name: 'Match history' })).toBeVisible({ timeout: 20_000 });
      await expect(a.getByTestId('case-file')).toHaveCount(1);
      await expect(a.getByTestId('archive-empty')).toHaveCount(0);
      await capture(a, 'archive-after-match');
      expect(pageErrors, 'uncaught page errors').toEqual([]);
      expect(logA.external, 'third-party requests (A)').toEqual([]);
      expect(logB.external, 'third-party requests (B)').toEqual([]);
      expect(logA.rasterImages, 'raster image requests (A)').toEqual([]);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });
});
