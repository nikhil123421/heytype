/**
 * Real-browser check of the Armory "key cabinet" (task 30.1; Req 44.23, 44.13, 44.28).
 *
 * One player registers through the real UI, opens the ARMORY, and the test captures screenshots at
 * 1280x800 and 1024x768 of the default shop, after a purchase (ACQUIRED stamp, new balance) and when
 * the purse can no longer pay (Not enough Coins, or a themed server error). Each state is checked for
 * contrast, flash rate and third-party requests.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { E2E_CONFIG_OVERRIDES } from './global-setup';
import {
  SCREENSHOT_DIR,
  checkContrast,
  measureFlashRate,
  screenshotAtViewports,
  uniqueUsername,
} from './helpers';

/** Power -> [category, target, duration label], as the server sends them (backend/app/config.py). */
const ROSTER = {
  PHANTOM_FINGERS: ['Disruption', 'Opponent', '8 s'],
  SHADOW_FLICKER: ['Disruption', 'Opponent', '8 s'],
  SUDDEN_SHIFT: ['Disruption', 'Opponent', '8 s'],
  DOUBLE_TAP_CURSE: ['Heavy Offense', 'Opponent', '8 s'],
  MIRROR_CURSE: ['Heavy Offense', 'Opponent', '8 s'],
  BACKSPACE_BAN: ['Tactical Control', 'Opponent', '8 s'],
  EXORCISM: ['Reactive Defense', 'Self', 'Instant'],
  IRON_WILL: ['Proactive Defense', 'Self', '30 s'],
  BLOOD_TAX: ['Punisher', 'Opponent', '20 s'],
  ADRENALINE_RUSH: ['Self-Buff', 'Self', '8 s'],
} as const;
const POWERS = Object.keys(ROSTER) as (keyof typeof ROSTER)[];
const REMOVED = ['FLIP_CURSE', 'FOG_OF_FEAR'] as const;
const PRICES = E2E_CONFIG_OVERRIDES as unknown as Record<string, number>;

interface StateReport {
  state: string;
  screenshots: string[];
  contrast: { checked: number; failures: unknown[]; indeterminate: number };
  flash: { transitions: number; maxPerSecond: number; elementsObserved: number };
}

const reports: StateReport[] = [];

async function register(page: Page, username: string): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'TAKE A SEAT' }).click();
  await page.getByLabel('Username').fill(username);
  await page.getByRole('button', { name: 'Ink my name' }).click();
  await expect(page.getByRole('button', { name: 'FIND MATCH' })).toBeVisible();
}

async function balanceOf(page: Page): Promise<number> {
  const text = (await page.getByTestId('coin-balance').textContent()) ?? '';
  return Number(/(\d+)/.exec(text)?.[1] ?? NaN);
}

async function capture(page: Page, state: string): Promise<void> {
  const shots = await screenshotAtViewports(page, `armory-${state}`, { fullPage: true });
  const contrast = await checkContrast(page);
  const flash = await measureFlashRate(page, 1500);
  reports.push({
    state,
    screenshots: shots,
    contrast: { checked: contrast.checked, failures: contrast.failures, indeterminate: contrast.indeterminate.length },
    flash: { transitions: flash.transitions, maxPerSecond: flash.maxPerSecond, elementsObserved: flash.elementsObserved },
  });
  expect.soft(contrast.failures, `contrast failures in ${state}`).toEqual([]);
  expect.soft(flash.maxPerSecond, `luminance transitions per second in ${state}`).toBeLessThanOrEqual(3);
}

test.describe('armory in a real browser', () => {
  test.setTimeout(240_000);

  test('key cabinet: default, after a purchase, insufficient coins', async ({ page, thirdParty }) => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.setViewportSize({ width: 1280, height: 800 });

    try {
      await register(page, uniqueUsername());
      await page.getByRole('button', { name: 'ARMORY', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'THE KEY CABINET' })).toBeVisible();

      // Default: exactly ten keys, each with its own SVG illustration, category, target, duration and price.
      await expect(page.locator('[data-testid^="shop-item-"]')).toHaveCount(POWERS.length);
      for (const removed of REMOVED) await expect(page.getByTestId(`shop-item-${removed}`)).toHaveCount(0);
      await expect(page.getByText(/Flip Curse|Fog of Fear/i)).toHaveCount(0);
      await expect(page.locator('img')).toHaveCount(0); // photographs are gone: only inline SVG
      const categories = [...new Set(POWERS.map((p) => ROSTER[p][0]))];
      await expect(page.locator('[data-testid^="shop-group-"]')).toHaveCount(categories.length);
      for (const category of categories) {
        const group = page.getByTestId(`shop-group-${category}`);
        await expect(group).toBeVisible();
        await expect(group.getByRole('heading', { level: 2, name: category })).toBeVisible();
      }
      for (const power of POWERS) {
        const [category, target, duration] = ROSTER[power];
        const item = page.getByTestId(`shop-item-${power}`);
        await expect(item).toBeVisible();
        await expect(item.getByTestId(`art-${power}`)).toBeVisible();
        await expect(item.locator('svg[data-testid^="art-"]')).toHaveCount(1);
        await expect(page.getByTestId(`shop-group-${category}`).getByTestId(`shop-item-${power}`)).toHaveCount(1);
        await expect(item.getByTestId(`category-${power}`)).toHaveText(category);
        await expect(item.getByTestId(`target-kind-${power}`)).toHaveText(target);
        await expect(item.getByTestId(`duration-${power}`)).toHaveText(duration);
        await expect(item.getByText(/^\d+ Coins$/)).toHaveText(`${PRICES[`price.${power}`]} Coins`);
        await expect(item.getByTestId(`owned-${power}`)).toHaveText('0');
      }
      await capture(page, 'default');

      // Purchase: stamp feedback by text, owned charge and balance change from the server.
      const phantom = page.getByTestId('shop-item-PHANTOM_FINGERS');
      const before = await balanceOf(page);
      await phantom.getByRole('button', { name: /^Buy for/ }).click();
      await expect(phantom.getByRole('status')).toContainText('ACQUIRED', { timeout: 30_000 });
      await expect(phantom.getByTestId('owned-PHANTOM_FINGERS')).toHaveText('1');
      await expect.poll(() => balanceOf(page)).toBe(before - PRICES['price.PHANTOM_FINGERS']);
      await capture(page, 'after-purchase');

      // Insufficient coins: buy ten at a time until the purse cannot pay (or the carry cap answers).
      const tax = page.getByTestId('shop-item-BLOOD_TAX');
      const quantity = tax.getByLabel('Blood Tax quantity value');
      const buy = tax.getByRole('button', { name: /^Buy for/ });
      for (let i = 0; i < 12; i++) {
        await quantity.fill('10');
        if (await buy.isDisabled()) break;
        await buy.click();
        await expect(tax.getByRole('status').or(tax.getByRole('alert'))).toBeVisible({ timeout: 30_000 });
        if (await tax.getByRole('alert').isVisible()) break;
      }
      const unaffordable = tax.getByText('Not enough Coins.');
      const serverError = tax.getByRole('alert');
      await expect(unaffordable.or(serverError)).toBeVisible();
      await capture(page, 'insufficient-coins');
    } finally {
      writeFileSync(path.join(SCREENSHOT_DIR, 'armory-report.json'), JSON.stringify(reports, null, 2));
      for (const r of reports) {
        test.info().annotations.push({
          type: `state ${r.state}`,
          description: `contrast ${r.contrast.checked} checked/${r.contrast.failures.length} failed/${r.contrast.indeterminate} indeterminate; flash max ${r.flash.maxPerSecond}/s`,
        });
      }
    }

    expect(pageErrors, 'uncaught page errors').toEqual([]);
    expect(thirdParty.external, 'third-party requests').toEqual([]);
    expect(thirdParty.rasterImages, 'raster image requests').toEqual([]);
  });
});
