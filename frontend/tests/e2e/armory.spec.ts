/**
 * Real-browser check of the Armory "cursed relics" (task 30.1; Req 44.23, 44.13, 44.28).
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
import {
  SCREENSHOT_DIR,
  checkContrast,
  measureFlashRate,
  screenshotAtViewports,
  uniqueUsername,
} from './helpers';

const POWERS = ['FLIP_CURSE', 'DOUBLE_TAP_CURSE', 'FOG_OF_FEAR', 'PHANTOM_FINGERS'] as const;

interface StateReport {
  state: string;
  screenshots: string[];
  contrast: { checked: number; failures: unknown[]; indeterminate: number };
  flash: { transitions: number; maxPerSecond: number; elementsObserved: number };
}

const reports: StateReport[] = [];

async function register(page: Page, username: string): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'TUNE IN' }).click();
  await page.getByLabel('Username').fill(username);
  await page.getByRole('button', { name: 'Enter the crypt' }).click();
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
  test.setTimeout(120_000);

  test('cursed relics: default, after a purchase, insufficient coins', async ({ page, thirdParty }) => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.setViewportSize({ width: 1280, height: 800 });

    try {
      await register(page, uniqueUsername());
      await page.getByRole('button', { name: 'ARMORY', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'CURSED RELICS' })).toBeVisible();

      // Default: four relics, each with its own SVG illustration and a torn price tag.
      for (const power of POWERS) {
        const item = page.getByTestId(`shop-item-${power}`);
        await expect(item).toBeVisible();
        await expect(item.getByTestId(`art-${power}`)).toBeVisible();
        await expect(item.getByText(/^\d+ Coins$/)).toBeVisible();
      }
      await capture(page, 'default');

      // Purchase: stamp feedback by text, owned charge and balance change from the server.
      const flip = page.getByTestId('shop-item-FLIP_CURSE');
      const before = await balanceOf(page);
      await flip.getByRole('button', { name: /^Buy for/ }).click();
      await expect(flip.getByRole('status')).toContainText('ACQUIRED');
      await expect(flip.getByTestId('owned-FLIP_CURSE')).toHaveText('1');
      await expect.poll(() => balanceOf(page)).toBeLessThan(before);
      await capture(page, 'after-purchase');

      // Insufficient coins: buy ten at a time until the purse cannot pay (or the satchel cap answers).
      const fog = page.getByTestId('shop-item-FOG_OF_FEAR');
      const quantity = fog.getByLabel('Fog of Fear quantity value');
      const buy = fog.getByRole('button', { name: /^Buy for/ });
      for (let i = 0; i < 12; i++) {
        await quantity.fill('10');
        if (await buy.isDisabled()) break;
        await buy.click();
        await expect(fog.getByRole('status').or(fog.getByRole('alert'))).toBeVisible();
        if (await fog.getByRole('alert').isVisible()) break;
      }
      const unaffordable = fog.getByText('Not enough Coins.');
      const serverError = fog.getByRole('alert');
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
  });
});
