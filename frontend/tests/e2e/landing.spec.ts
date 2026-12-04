/**
 * Real-browser check of the name entry and the start screen (task 26.1; Req 44.17, 44.18, 44.24, 44.28).
 * Screenshots at 1280x800 and 1024x768, contrast, flash rate and the third-party request log.
 */
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { checkContrast, measureFlashRate, screenshotAtViewports, uniqueUsername, VIEWPORTS } from './helpers';

async function audit(page: Page, info: TestInfo, name: string): Promise<void> {
  const files = await screenshotAtViewports(page, name);
  expect(files).toHaveLength(VIEWPORTS.length);

  const contrast = await checkContrast(page);
  info.annotations.push({
    type: `contrast:${name}`,
    description: `${contrast.checked} checked, ${contrast.failures.length} failures, ${contrast.indeterminate.length} over images`,
  });
  expect(contrast.failures, `contrast failures on ${name}`).toEqual([]);

  const flash = await measureFlashRate(page, 3000);
  info.annotations.push({ type: `flash:${name}`, description: JSON.stringify(flash) });
  expect(flash.maxPerSecond, `luminance transitions per second on ${name}`).toBeLessThanOrEqual(3);
}

test.describe('start screen and name entry', () => {
  test('guest start screen, name entry (empty and error) and player start screen', async ({ page, thirdParty }, info) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await audit(page, info, 'landing-guest');

    await page.getByRole('button', { name: 'Play as guest' }).click();
    await expect(page.getByTestId('name-sheet')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-family', /Butcherman/);
    await page.waitForLoadState('networkidle');
    await audit(page, info, 'username-empty');

    await page.getByRole('button', { name: 'Ink my name' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await audit(page, info, 'username-error');

    await page.getByLabel('Username').fill(uniqueUsername());
    await page.getByRole('button', { name: 'Ink my name' }).click();
    await expect(page.getByRole('button', { name: 'FIND MATCH' })).toBeVisible();
    await expect(page.getByTestId('landing-signal')).toContainText(/RIBBON LOADED/);
    await expect(page.getByTestId('landing-coins')).toHaveText(/^\d+$/);
    await expect(page.getByTestId('landing-charges')).toHaveText(/^\d+$/);
    await expect(page.getByRole('button', { name: 'CREATE PRIVATE ROOM' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'JOIN ROOM' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await audit(page, info, 'landing-player');

    expect(thirdParty.external, 'requests to hosts other than localhost/127.0.0.1').toEqual([]);
  });
});
