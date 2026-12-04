/**
 * A private room with three browser contexts: A creates, B and C join by code. The countdown starts
 * only once all three are ready, the race runs, and the results rank three typists. A fourth join
 * works (the room holds four) and a fifth is rejected with the room-full message.
 */
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { SCREENSHOT_DIR, ThirdPartyLog, screenshotAtViewports, uniqueUsername } from './helpers';
import { registerPlayer, typeSome } from './flows';

async function join(page: Page, code: string): Promise<void> {
  await page.locator('input[name="room_code"]').fill(code);
  await page.getByRole('button', { name: 'JOIN ROOM' }).click();
}

test('private room: three typists race, a fourth can join, a fifth is turned away', async ({ browser, baseURL }) => {
  test.setTimeout(360_000);
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const logs = Array.from({ length: 5 }, () => new ThirdPartyLog());
  const ctxs = await Promise.all(
    logs.map(async (log) => {
      const ctx = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 800 } });
      log.attach(ctx);
      return ctx;
    }),
  );
  const pages = await Promise.all(ctxs.map((c) => c.newPage()));
  const [a, b, c, d, e] = pages;
  const pageErrors: string[] = [];
  pages.forEach((p, i) => p.on('pageerror', (err) => pageErrors.push(`${i}: ${err.message}`)));
  const members = (p: Page) => p.getByRole('list', { name: 'Room members' }).locator('li:not([data-testid="empty-slot"])');

  try {
    const names = pages.map(() => uniqueUsername());
    for (const [i, p] of pages.entries()) await registerPlayer(p, names[i]);

    // A creates the room; B and C join by code.
    await a.getByRole('button', { name: 'CREATE PRIVATE ROOM' }).click();
    const codeEl = a.getByLabel('Room code', { exact: true });
    await expect(codeEl).toHaveText(/^\s*[A-Z0-9]{6}\s*$/, { timeout: 15_000 });
    const code = ((await codeEl.textContent()) ?? '').trim();
    await join(b, code);
    await join(c, code);
    for (const p of [a, b, c]) {
      await expect(p.getByRole('heading', { name: 'READY THE KEYS' })).toBeVisible({ timeout: 20_000 });
      await expect(members(p)).toHaveCount(3, { timeout: 20_000 });
    }

    // A fourth join works; every lobby shows four members.
    await join(d, code);
    await expect(d.getByRole('heading', { name: 'READY THE KEYS' })).toBeVisible({ timeout: 20_000 });
    for (const p of [a, b, c, d]) await expect(members(p)).toHaveCount(4, { timeout: 20_000 });
    await screenshotAtViewports(a, 'room-4p-lobby', { fullPage: true });

    // A fifth is rejected with the room-full message and stays on the start screen.
    await join(e, code);
    await expect(e.getByRole('alert')).toContainText('All four seats are taken', { timeout: 15_000 });
    await expect(e.getByRole('button', { name: 'FIND MATCH' })).toBeVisible();

    // D leaves, back to three.
    await d.getByRole('button', { name: 'Leave room' }).click();
    await expect(d.getByRole('button', { name: 'FIND MATCH' })).toBeVisible({ timeout: 20_000 });
    for (const p of [a, b, c]) await expect(members(p)).toHaveCount(3, { timeout: 20_000 });
    await screenshotAtViewports(b, 'room-3p-lobby', { fullPage: true });

    // Two ready is not enough: no countdown anywhere.
    await a.getByRole('switch').click();
    await b.getByRole('switch').click();
    await expect(a.getByRole('switch')).toBeChecked();
    await expect(b.getByRole('switch')).toBeChecked();
    await a.waitForTimeout(4000);
    for (const p of [a, b, c]) await expect(p.getByTestId('countdown')).toHaveCount(0);

    // The third ready starts the countdown for all three.
    await c.getByRole('switch').click();
    for (const p of [a, b, c]) await expect(p.getByTestId('countdown')).toBeVisible({ timeout: 20_000 });
    await expect(a.getByTestId('countdown')).toBeHidden({ timeout: 20_000 });
    for (const p of [a, b, c]) await expect(p.getByTestId('app-shell')).toHaveAttribute('data-racing', 'true');
    // Three race lanes on every screen.
    for (const p of [a, b, c]) await expect(p.getByRole('region', { name: 'Race progress' }).getByRole('listitem')).toHaveCount(3);
    await typeSome(a, 36);
    await typeSome(b, 20);
    await typeSome(c, 8);
    await screenshotAtViewports(a, 'room-3p-arena');

    // Results rank three players, the leader first.
    for (const p of [a, b, c]) {
      await expect(p.getByRole('heading', { name: 'Page closed' })).toBeVisible({ timeout: 150_000 });
      await expect(p.getByRole('table', { name: 'Match results' }).locator('tbody tr')).toHaveCount(3);
    }
    await expect(a.getByTestId('winner-name')).toHaveText(names[0]);
    const firstRow = await a.getByRole('table', { name: 'Match results' }).locator('tbody tr').first().innerText();
    expect(firstRow).toContain(names[0]);
    await screenshotAtViewports(a, 'room-3p-results', { fullPage: true });

    expect(pageErrors, 'uncaught page errors').toEqual([]);
    for (const [i, log] of logs.entries()) expect(log.external, `third-party requests (${i})`).toEqual([]);
  } finally {
    await Promise.all(ctxs.map((x) => x.close()));
  }
});
