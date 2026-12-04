/**
 * Asset checks (task 47.2; Req 46.2, 46.10, 46.12).
 *
 * 1. ASSET_CREDITS.md matches what ships: no raster file under src/ or public/, every file in
 *    public/ is named in the credits, and the font table equals the installed @fontsource packages.
 * 2. Walking the signed-in screens, the browser makes no third-party request (images included),
 *    no raster image request, and the pages contain no <img> element: all art is inline SVG.
 */
import { test, expect } from './fixtures';
import { checkAssetCredits, uniqueUsername } from './helpers';
import { registerPlayer } from './flows';

test('ASSET_CREDITS.md is consistent with the shipped assets and font packages', () => {
  const report = checkAssetCredits();
  expect(report.rasterFiles, 'raster image files in src/ or public/').toEqual([]);
  expect(report.uncreditedPublicFiles, 'public/ files missing from ASSET_CREDITS.md').toEqual([]);
  expect(report.fontMismatches, 'font packages that differ from ASSET_CREDITS.md').toEqual([]);
  expect(report.staleCredits, 'credited packages that are not dependencies').toEqual([]);
});

test('no third-party, raster or <img> image on any screen', async ({ page, thirdParty, baseURL }) => {
  test.setTimeout(120_000);
  await registerPlayer(page, uniqueUsername());
  const origin = new URL(baseURL!).origin;
  for (const nav of ['ARMORY', 'ARCHIVE', 'PROFILE', 'PLAY']) {
    await page.getByRole('button', { name: nav, exact: true }).click();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('img'), `<img> elements on ${nav}`).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'CREATE PRIVATE ROOM' }).click();
  await expect(page.getByRole('region', { name: 'Loadout' })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('img')).toHaveCount(0);

  expect(thirdParty.external, 'third-party requests').toEqual([]);
  expect(thirdParty.images.filter((u) => new URL(u).origin !== origin), 'image requests to other origins').toEqual([]);
  expect(thirdParty.rasterImages, 'raster image requests').toEqual([]);
});
