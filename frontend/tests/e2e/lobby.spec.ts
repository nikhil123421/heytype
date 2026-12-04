/**
 * Real-browser check of the Lobby (task 28.1; Req 44.19, 44.28).
 *
 * Player A creates a private room (1 member), player B joins with the code (2 members), then A
 * readies (one ready). Each state is screenshotted at 1280x800 and 1024x768, checked for contrast and
 * flash rate, and the third-party request log must stay empty.
 */
import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import { buyPowers, pickLoadout, registerPlayer } from './flows';
import { ThirdPartyLog, checkContrast, measureFlashRate, screenshotAtViewports, uniqueUsername } from './helpers';

async function capture(page: Page, state: string): Promise<void> {
  await screenshotAtViewports(page, `lobby-${state}`);
  const contrast = await checkContrast(page);
  const flash = await measureFlashRate(page, 1500);
  expect.soft(contrast.failures, `contrast failures in lobby ${state}`).toEqual([]);
  expect.soft(flash.maxPerSecond, `luminance transitions per second in lobby ${state}`).toBeLessThanOrEqual(3);
}

test('loadout picker: owned Powers only, up to four in Alt+1..4 order, server-confirmed', async ({ page, thirdParty }) => {
  test.setTimeout(300_000);
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await registerPlayer(page, uniqueUsername());
  const owned = ['EXORCISM', 'IRON_WILL', 'SHADOW_FLICKER', 'MIRROR_CURSE', 'BLOOD_TAX'];
  await buyPowers(page, owned);
  await page.getByRole('button', { name: 'CREATE PRIVATE ROOM' }).click();
  await expect(page.getByRole('region', { name: 'Loadout' })).toBeVisible({ timeout: 15_000 });

  // Empty at first; Powers that are not owned are marked and cannot be picked.
  await expect(page.getByTestId('loadout-count')).toContainText('0 of 4 chosen');
  await expect(page.getByTestId('loadout-status-BACKSPACE_BAN')).toHaveText('Not owned');
  await page.getByTestId('loadout-pick-BACKSPACE_BAN').click({ force: true }); // aria-disabled: not actionable
  await expect(page.getByTestId('loadout-count')).toContainText('0 of 4 chosen');
  await expect(page.getByTestId('loadout-pick-EXORCISM')).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('loadout-status-EXORCISM')).toHaveText('Available');
  for (const slot of [1, 2, 3, 4]) await expect(page.getByTestId(`loadout-slot-${slot}`)).toContainText('Empty');

  // A Self_Power and Offensive_Powers, in order; the server confirms each change.
  await pickLoadout(page, ['SHADOW_FLICKER', 'EXORCISM', 'MIRROR_CURSE', 'IRON_WILL']);
  await expect(page.getByTestId('loadout-status-EXORCISM')).toHaveText('Slot 2');
  // Full: the fifth owned Power cannot be added.
  await expect(page.getByTestId('loadout-status-BLOOD_TAX')).toHaveText('Loadout full');
  await page.getByTestId('loadout-pick-BLOOD_TAX').click({ force: true }); // aria-disabled: not actionable
  await expect(page.getByTestId('loadout-count')).toContainText('4 of 4 chosen');
  await expect(page.getByTestId('loadout-pick-BLOOD_TAX')).toHaveAttribute('aria-checked', 'false');
  await capture(page, 'loadout-full');

  // Removing one closes the gap: later Powers move up one slot.
  await page.getByTestId('loadout-pick-EXORCISM').click();
  await expect(page.getByTestId('loadout-count')).toContainText('3 of 4 chosen');
  await expect(page.getByTestId('loadout-slot-2')).toContainText('Mirror Curse');
  await expect(page.getByTestId('loadout-slot-3')).toContainText('Iron Will');
  await expect(page.getByTestId('loadout-slot-4')).toContainText('Empty');
  await expect(page.getByTestId('loadout-status-BLOOD_TAX')).toHaveText('Available');
  await capture(page, 'loadout-three');

  expect(pageErrors, 'uncaught page errors').toEqual([]);
  expect(thirdParty.external, 'third-party requests').toEqual([]);
  expect(thirdParty.rasterImages, 'raster image requests').toEqual([]);
});

test('lobby with one member, two members and one ready', async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const logA = new ThirdPartyLog();
  const logB = new ThirdPartyLog();
  const ctxA = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 800 } });
  const ctxB = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 800 } });
  logA.attach(ctxA);
  logB.attach(ctxB);
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  try {
    await registerPlayer(a, uniqueUsername());
    await registerPlayer(b, uniqueUsername());

    await a.getByRole('button', { name: 'CREATE PRIVATE ROOM' }).click();
    await expect(a.getByLabel('Room code', { exact: true })).toHaveText(/^\s*[A-Z0-9]{6}\s*$/, { timeout: 15_000 });
    const code = (await a.getByLabel('Room code', { exact: true }).textContent())?.trim() ?? '';
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    await expect(a.getByTestId('room-code-tag')).toContainText(code);
    await expect(a.getByTestId('empty-slot')).toHaveCount(3);
    await expect(a.getByText('Empty seat').first()).toBeVisible();
    await capture(a, 'one-member');

    await b.locator('input[name="room_code"]').fill(code);
    await b.getByRole('button', { name: 'JOIN ROOM' }).click();
    await expect(b.getByRole('switch')).toBeVisible();
    await expect(a.getByTestId('empty-slot')).toHaveCount(2);
    await capture(a, 'two-members');

    await a.getByRole('switch').click();
    await expect(a.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    await expect(a.getByRole('switch')).toContainText('Ready. Click to wait');
    await expect(a.getByTestId('stamp')).toBeVisible();
    await expect(b.getByRole('list', { name: 'Room members' })).toContainText('READY');
    await capture(a, 'one-ready');
    await capture(b, 'one-ready-other');

    expect(logA.external, 'third-party requests (A)').toEqual([]);
    expect(logB.external, 'third-party requests (B)').toEqual([]);
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});
