/**
 * Asset checks.
 *
 * 1. ASSET_CREDITS.md matches what ships: no raster file outside the credited public/images,
 *    every file in public/ is named in the credits, and the font table equals the installed
 *    @fontsource packages.
 * 2. Walking the signed-in screens, the browser makes no third-party request (images included),
 *    every <img> is a self-hosted photograph under /images/, and no other raster image loads.
 */
import { test, expect } from './fixtures';
import { checkAssetCredits, uniqueUsername } from './helpers';
import { registerPlayer } from './flows';

test('ASSET_CREDITS.md is consistent with the shipped assets and font packages', () => {
  const report = checkAssetCredits();
  expect(report.rasterFiles, 'uncredited raster image files in src/ or public/').toEqual([]);
  expect(report.uncreditedPublicFiles, 'public/ files missing from ASSET_CREDITS.md').toEqual([]);
  expect(report.fontMismatches, 'font packages that differ from ASSET_CREDITS.md').toEqual([]);
  expect(report.staleCredits, 'credited packages that are not dependencies').toEqual([]);
});

test('every image on every screen is self-hosted', async ({ page, thirdParty, baseURL }) => {
  test.setTimeout(120_000);
  await registerPlayer(page, uniqueUsername());
  const origin = new URL(baseURL!).origin;
  const ownImgOnly = async (where: string) => {
    const srcs = await page.locator('img').evaluateAll((els) => els.map((e) => (e as HTMLImageElement).currentSrc || (e as HTMLImageElement).src));
    for (const s of srcs) {
      const u = new URL(s);
      expect(u.origin, `<img> origin on ${where}`).toBe(origin);
      expect(u.pathname.startsWith('/images/'), `<img> path on ${where}: ${u.pathname}`).toBe(true);
    }
  };
  for (const nav of ['ARMORY', 'ARCHIVE', 'PROFILE', 'PLAY']) {
    await page.getByRole('button', { name: nav, exact: true }).click();
    await page.waitForLoadState('networkidle');
    await ownImgOnly(nav);
  }
  await page.getByRole('button', { name: 'CREATE PRIVATE ROOM' }).click();
  await expect(page.getByRole('region', { name: 'Loadout' })).toBeVisible({ timeout: 15_000 });
  await ownImgOnly('lobby');

  expect(thirdParty.external, 'third-party requests').toEqual([]);
  expect(thirdParty.images.filter((u) => new URL(u).origin !== origin), 'image requests to other origins').toEqual([]);
  expect(thirdParty.rasterImages, 'raster image requests outside /images/').toEqual([]);
});
