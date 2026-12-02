/**
 * Real-browser check of the results screen "case closed" (task 29.1; Req 44.22, 43.23, 44.28).
 *
 * Two real browser contexts play a private-room Match. Only A types, so A has a score above 0 and is
 * the Winner. Both result screens are screenshotted at 1280x800 and 1024x768, checked for contrast and
 * flash rate, and the third-party request log must stay empty.
 */
import { test, expect } from './fixtures';
import {
  ThirdPartyLog,
  checkContrast,
  measureFlashRate,
  screenshotAtViewports,
  uniqueUsername,
} from './helpers';
import { registerPlayer, startPrivateMatch, typeSome } from './flows';

test('results with a Winner: SURVIVOR card, evidence table, actions', async ({ browser, baseURL }) => {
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
    await registerPlayer(a, uniqueUsername());
    await registerPlayer(b, uniqueUsername());
    await startPrivateMatch(a, b);
    await expect(a.getByTestId('countdown')).toBeHidden({ timeout: 15_000 });
    await expect(a.getByTestId('app-shell')).toHaveAttribute('data-racing', 'true');
    await typeSome(a, 40);
    await expect(a.getByRole('heading', { name: 'Transmission Archived' })).toBeVisible({ timeout: 150_000 });
    await expect(b.getByRole('heading', { name: 'Transmission Archived' })).toBeVisible({ timeout: 30_000 });

    for (const [who, page] of [['A', a], ['B', b]] as const) {
      await expect(page.getByTestId('match-duration')).toBeVisible();
      await expect(page.getByTestId('winner-announcement')).toBeVisible();
      await expect(page.getByTestId('winner-announcement').getByTestId('stamp')).toHaveText('SURVIVOR');
      await expect(page.getByRole('table', { name: 'Match results' }).locator('tbody tr')).toHaveCount(2);
      await expect(page.getByRole('button', { name: /^Rematch/ })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Return to station' })).toBeVisible();
      await expect(page.getByTestId('no-winner')).toHaveCount(0);
      // Let the reveal and stamp finish before capturing.
      await page.waitForTimeout(1000);
      await screenshotAtViewports(page, `results-winner-${who}`, { fullPage: true });
      const contrast = await checkContrast(page);
      const flash = await measureFlashRate(page, 1500);
      expect.soft(contrast.failures, `contrast failures in results ${who}`).toEqual([]);
      expect.soft(flash.maxPerSecond, `luminance transitions per second in results ${who}`).toBeLessThanOrEqual(3);
    }
    expect(pageErrors, 'uncaught page errors').toEqual([]);
    expect(logA.external, 'third-party requests (A)').toEqual([]);
    expect(logB.external, 'third-party requests (B)').toEqual([]);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});
