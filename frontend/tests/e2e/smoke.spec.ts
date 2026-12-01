import { test, expect } from './fixtures';
import { checkContrast, measureFlashRate, screenshotAtViewports, VIEWPORTS } from './helpers';

test.describe('harness smoke: landing page', () => {
  test('loads, screenshots, contrast, flash rate, no third-party requests', async ({ page, thirdParty }, info) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('body')).not.toBeEmpty();

    const files = await screenshotAtViewports(page, 'smoke-landing');
    expect(files).toHaveLength(VIEWPORTS.length);

    // Strict helpers; assertions are soft until the redesigned screens land (tasks 25-31).
    const contrast = await checkContrast(page);
    info.annotations.push({
      type: 'contrast',
      description: `${contrast.checked} text runs checked, ${contrast.failures.length} failures, ${contrast.indeterminate.length} indeterminate`,
    });
    for (const f of contrast.failures) {
      info.annotations.push({ type: 'contrast-failure', description: `${f.selector} "${f.text}" ${f.ratio}:1 < ${f.required} (${f.color} on ${f.background})` });
    }
    expect.soft(contrast.failures, 'contrast failures').toEqual([]);

    const flash = await measureFlashRate(page, 3000);
    info.annotations.push({ type: 'flash', description: JSON.stringify(flash) });
    expect.soft(flash.maxPerSecond, 'luminance transitions in the busiest second').toBeLessThanOrEqual(3);

    expect(thirdParty.external, 'requests to hosts other than localhost/127.0.0.1').toEqual([]);
  });
});
