/** Shared real-UI flow helpers for specs that need a finished Match (copied from arena.spec.ts, which is left untouched). */
import type { Page } from '@playwright/test';
import { expect } from './fixtures';

export async function registerPlayer(page: Page, username: string): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Play as guest' }).click();
  await page.getByLabel('Username').fill(username);
  await page.getByRole('button', { name: 'Ink my name' }).click();
  await expect(page.getByRole('button', { name: 'FIND MATCH' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('landing-signal')).toHaveText('RIBBON LOADED', { timeout: 15_000 });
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

/** Display names of the ten Powers (src/components/shop/powerInfo.tsx). */
export const POWER_DISPLAY: Record<string, string> = {
  PHANTOM_FINGERS: 'Phantom Fingers',
  SHADOW_FLICKER: 'Shadow Flicker',
  SUDDEN_SHIFT: 'Sudden Shift',
  DOUBLE_TAP_CURSE: 'Double Tap Curse',
  MIRROR_CURSE: 'Mirror Curse',
  BACKSPACE_BAN: 'Backspace Ban',
  EXORCISM: 'Exorcism',
  IRON_WILL: 'Iron Will',
  BLOOD_TAX: 'Blood Tax',
  ADRENALINE_RUSH: 'Adrenaline Rush',
};

/** Buys one charge of each Power in the ARMORY through the real UI, then returns to the start screen. */
export async function buyPowers(page: Page, powers: readonly string[], quantities: Record<string, number> = {}): Promise<void> {
  await page.getByRole('button', { name: 'ARMORY', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'THE KEY CABINET' })).toBeVisible();
  for (const power of powers) {
    const item = page.getByTestId(`shop-item-${power}`);
    const quantity = quantities[power] ?? 1;
    await expect(item).toBeVisible();
    if (quantity !== 1) await item.getByLabel(`${POWER_DISPLAY[power]} quantity value`).fill(String(quantity));
    await item.getByRole('button', { name: /^Buy for/ }).click();
    await expect(item.getByTestId(`owned-${power}`)).toHaveText(String(quantity), { timeout: 30_000 }); // purchases are database round trips
  }
  await page.getByRole('button', { name: 'PLAY', exact: true }).click();
}

/** Picks the Loadout in the Lobby, in Alt+1..4 order, and waits for the server's confirmation of each slot. */
export async function pickLoadout(page: Page, powers: readonly string[]): Promise<void> {
  for (const [i, power] of powers.entries()) {
    const pick = page.getByTestId(`loadout-pick-${power}`);
    await expect(pick).toBeVisible();
    await pick.click();
    await expect(page.getByTestId(`loadout-slot-${i + 1}`)).toContainText(POWER_DISPLAY[power]);
    await expect(pick).toHaveAttribute('aria-checked', 'true');
  }
  await expect(page.getByTestId('loadout-count')).toContainText(`${powers.length} of 4 chosen`);
}

/** The Player_Token of a signed-in page. Used only as a request header; never log it. */
export async function sessionToken(page: Page): Promise<string> {
  const token = await page.evaluate(
    () => sessionStorage.getItem('hextype.guest_token') ?? localStorage.getItem('hextype.player_token'),
  );
  if (!token) throw new Error('no session token in the page');
  return token;
}
