/**
 * Guest play through the real UI: name entry with compact guest note, buying a Power,
 * reload keeps the guest (sessionStorage), a fresh browser context is signed out, the Archive shows
 * the Google prompt, and no Google button exists because Supabase is not configured in e2e.
 */
import { test, expect } from './fixtures';
import { uniqueUsername } from './helpers';
import { buyPowers, registerPlayer } from './flows';

test('guest: name entry, notice, purchase, reload, new context, archive prompt, no Google button', async ({ browser, baseURL, page, thirdParty }) => {
  test.setTimeout(120_000);
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  // Signed out: Supabase is not configured in e2e, so Google is shown disabled with the reason.
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Play as guest' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Continue with Google/i })).toBeDisabled();
  await expect(page.getByText(/not switched on/i)).toBeVisible();
  await expect(page.getByTestId('guest-notice')).toHaveCount(0);

  // Name entry carries the compact guest info note.
  const username = uniqueUsername();
  await page.getByRole('button', { name: 'Play as guest' }).click();
  await expect(page.getByTestId('guest-notice')).toBeVisible();
  await expect(page.getByTestId('guest-notice')).toContainText('not saved');
  await page.getByLabel('Username').fill(username);
  await page.getByRole('button', { name: 'Ink my name' }).click();
  await expect(page.getByRole('button', { name: 'FIND MATCH' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('landing-signal')).toHaveText('SIGNAL LIVE', { timeout: 15_000 });
  await expect(page.getByTestId('guest-notice')).toHaveCount(0);
  await expect(page.getByTestId('guest-tag').first()).toBeVisible();
  await expect(page.getByText(username)).toBeVisible();
  const tokens = await page.evaluate(() => ({
    session: sessionStorage.getItem('hextype.guest_token') !== null,
    local: localStorage.getItem('hextype.player_token') !== null,
  }));
  expect(tokens, 'a guest token lives in sessionStorage only').toEqual({ session: true, local: false });

  // Buy a Power: coins drop, the charge shows.
  const coinsBefore = Number(await page.getByTestId('landing-coins').textContent());
  const chargesBefore = Number(await page.getByTestId('landing-charges').textContent());
  await buyPowers(page, ['PHANTOM_FINGERS']);
  await expect(page.getByTestId('landing-charges')).toHaveText(String(chargesBefore + 1), { timeout: 15_000 });
  expect(Number(await page.getByTestId('landing-coins').textContent())).toBeLessThan(coinsBefore);

  // Reload keeps the guest and what it bought.
  const coinsAfter = await page.getByTestId('landing-coins').textContent();
  await page.reload();
  await expect(page.getByRole('button', { name: 'FIND MATCH' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(username)).toBeVisible();
  await expect(page.getByTestId('landing-coins')).toHaveText(coinsAfter ?? '', { timeout: 15_000 });
  await expect(page.getByTestId('landing-charges')).toHaveText(String(chargesBefore + 1));

  // The Archive shows the Google prompt (no stats, no Google button without Supabase).
  await page.getByRole('button', { name: 'ARCHIVE', exact: true }).click();
  await expect(page.getByTestId('archive-guest')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('archive-guest')).toContainText('Sign in with Google');
  await expect(page.getByRole('button', { name: /Continue with Google/i })).toHaveCount(0);
  await expect(page.getByTestId('case-file')).toHaveCount(0);

  // A new browser context has no sessionStorage: signed out.
  const ctx2 = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 800 } });
  try {
    const p2 = await ctx2.newPage();
    await p2.goto('/');
    await expect(p2.getByRole('button', { name: 'Play as guest' })).toBeVisible({ timeout: 20_000 });
    await expect(p2.getByRole('button', { name: 'FIND MATCH' })).toHaveCount(0);
  } finally {
    await ctx2.close();
  }

  expect(pageErrors, 'uncaught page errors').toEqual([]);
  expect(thirdParty.external, 'third-party requests').toEqual([]);
});
