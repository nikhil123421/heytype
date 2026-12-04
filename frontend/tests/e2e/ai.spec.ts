/**
 * A guest plays a full Match vs the AI (Easy) through the real UI against the real backend.
 * Start screen VS AI card -> countdown straight away -> bot lane tagged AI -> race -> results
 * labelled "vs AI · Easy" without "Find new match" -> Rematch replays the same level.
 * The 90 s Match comes from global-setup's override; the bot types at ~30 WPM.
 */
import { mkdirSync } from 'node:fs';
import { test, expect } from './fixtures';
import { SCREENSHOT_DIR, screenshotAtViewports, uniqueUsername } from './helpers';
import { registerPlayer, typeSome } from './flows';

test('guest plays vs AI Easy to results, then rematches', async ({ page, thirdParty }) => {
  test.setTimeout(240_000);
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const username = uniqueUsername();
  await registerPlayer(page, username);

  const coinsBefore = Number(await page.getByTestId('landing-coins').textContent());
  expect(Number.isFinite(coinsBefore)).toBe(true);
  // Both mode-card photos decode (lazy images are scrolled into view first).
  for (const id of ['mode-multiplayer', 'mode-vs-ai']) {
    const img = page.getByTestId(id).locator('img').first();
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await screenshotAtViewports(page, 'ai-start-mode-cards', { fullPage: true });

  // The two equal mode cards.
  await expect(page.getByTestId('mode-multiplayer')).toBeVisible();
  await expect(page.getByTestId('mode-vs-ai')).toBeVisible();
  for (const level of ['easy', 'medium', 'hard']) await expect(page.getByTestId(`ai-${level}`)).toBeVisible();

  // Easy: no lobby, the countdown starts straight away.
  await page.getByTestId('ai-easy').click();
  await expect(page.getByTestId('countdown')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('vs-machine')).toContainText('EASY');
  await expect(page.getByTestId('bot-tag')).toBeVisible();
  await expect(page.getByTestId('bot-tag')).toHaveText('AI');
  await expect(page.getByTestId('guest-tag').first()).toBeVisible();

  await expect(page.getByTestId('countdown')).toBeHidden({ timeout: 20_000 });
  await expect(page.getByTestId('app-shell')).toHaveAttribute('data-racing', 'true');
  await expect(page.getByRole('button', { name: 'Exit match' })).toBeVisible();
  await typeSome(page, 24);
  await expect(page.getByTestId('local-chars')).not.toHaveText('0');

  await expect(page.getByRole('heading', { name: 'Page closed' })).toBeVisible({ timeout: 150_000 });
  await expect(page.getByTestId('match-mode')).toHaveText('vs AI · Easy');
  await expect(page.getByRole('button', { name: 'Find new match' })).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Match results' }).locator('tbody tr')).toHaveCount(2);
  await expect(page.getByRole('table', { name: 'Match results' }).getByTestId('guest-tag')).toHaveCount(1);
  await expect(page.getByTestId('own-coins')).toHaveText(/^\d+$/, { timeout: 20_000 });
  const earned = Number(await page.getByTestId('own-coins').textContent());
  expect(earned).toBeLessThanOrEqual(14);
  await screenshotAtViewports(page, 'ai-results', { fullPage: true });

  // Rematch replays the same level; Exit match returns to the start screen.
  await page.getByRole('button', { name: 'Rematch' }).click();
  await expect(page.getByTestId('countdown')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('vs-machine')).toContainText('EASY');
  await expect(page.getByTestId('bot-tag')).toBeVisible();
  await page.getByRole('button', { name: 'Exit match' }).click();
  await expect(page.getByRole('button', { name: 'FIND MATCH' })).toBeVisible({ timeout: 20_000 });

  expect(pageErrors, 'uncaught page errors').toEqual([]);
  expect(thirdParty.external, 'third-party requests').toEqual([]);
});
