/** Shared real-UI flow helpers for specs that need a finished Match (copied from arena.spec.ts, which is left untouched). */
import type { Page } from '@playwright/test';
import { expect } from './fixtures';

export async function registerPlayer(page: Page, username: string): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'TUNE IN' }).click();
  await page.getByLabel('Username').fill(username);
  await page.getByRole('button', { name: 'Enter the crypt' }).click();
  await expect(page.getByRole('button', { name: 'FIND MATCH' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('landing-signal')).toHaveText('SIGNAL DETECTED', { timeout: 15_000 });
}

/** The next characters to type: every pending character in the windowed Passage, in order. */
export async function pendingText(page: Page): Promise<string> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-testid="passage"] [data-state="pending"]'))
      .map((e) => e.textContent ?? '')
      .join(''),
  );
}

export async function typeSome(page: Page, count: number): Promise<void> {
  let left = count;
  while (left > 0) {
    const next = (await pendingText(page)).slice(0, Math.min(4, left));
    if (!next) return;
    await page.keyboard.type(next, { delay: 90 });
    left -= next.length;
    await page.waitForTimeout(120);
  }
}

/** A creates a private room, B joins with the code, both ready. Returns once A sees the countdown. */
export async function startPrivateMatch(a: Page, b: Page): Promise<void> {
  await a.getByRole('button', { name: 'CREATE PRIVATE ROOM' }).click();
  const codeEl = a.getByLabel('Room code', { exact: true });
  await expect(codeEl).toHaveText(/^\s*[A-Z0-9]{6}\s*$/, { timeout: 15_000 });
  const code = (await codeEl.textContent())?.trim() ?? '';
  expect(code).toMatch(/^[A-Z0-9]{6}$/);
  await b.locator('input[name="room_code"]').fill(code);
  await b.getByRole('button', { name: 'JOIN ROOM' }).click();
  await expect(b.getByRole('switch')).toBeVisible();
  await a.getByRole('switch').click();
  await b.getByRole('switch').click();
  await expect(a.getByTestId('countdown')).toBeVisible({ timeout: 15_000 });
}
