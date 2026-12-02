/**
 * Real-browser check of the Lobby (task 28.1; Req 44.19, 44.28).
 *
 * Player A creates a private room (1 member), player B joins with the code (2 members), then A
 * readies (one ready). Each state is screenshotted at 1280x800 and 1024x768, checked for contrast and
 * flash rate, and the third-party request log must stay empty.
 */
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { ThirdPartyLog, checkContrast, measureFlashRate, screenshotAtViewports, uniqueUsername } from './helpers';

async function register(page: Page, username: string): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'TUNE IN' }).click();
  await page.getByLabel('Username').fill(username);
  await page.getByRole('button', { name: 'Enter the crypt' }).click();
  await expect(page.getByRole('button', { name: 'FIND MATCH' })).toBeVisible();
}

async function capture(page: Page, state: string): Promise<void> {
  await screenshotAtViewports(page, `lobby-${state}`);
  const contrast = await checkContrast(page);
  const flash = await measureFlashRate(page, 1500);
  expect.soft(contrast.failures, `contrast failures in lobby ${state}`).toEqual([]);
  expect.soft(flash.maxPerSecond, `luminance transitions per second in lobby ${state}`).toBeLessThanOrEqual(3);
}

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
    await register(a, uniqueUsername());
    await register(b, uniqueUsername());

    await a.getByRole('button', { name: 'CREATE PRIVATE ROOM' }).click();
    const code = (await a.getByLabel('Room code', { exact: true }).textContent())?.trim() ?? '';
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
    await expect(a.getByTestId('room-code-tag')).toContainText(code);
    await expect(a.getByTestId('empty-slot')).toHaveCount(3);
    await expect(a.getByText('awaiting a soul').first()).toBeVisible();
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
