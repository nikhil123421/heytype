/**
 * Task 24.1: the DOM passage sits exactly on the CRT glass and is pixel-clean.
 *
 * Renders `/?scenePreview=arena` (dev only, SwiftShader) with the sample overlay
 * (PREVIEW DATA, src/dev/ArenaPreviewOverlay.tsx), saves tests/perf/screenshots/arena-24.1.png,
 * and measures from real pixels:
 *   - the glass panel rectangle against computeScreenRect(viewport),
 *   - flatness: the text-free strip of the passage and the whole passage rect have
 *     the same pixels in two frames taken 150 ms apart (no grain, no animation),
 *   - the background is one exact colour, and the text colours appear undistorted,
 *   - the contrast ratio of those colours, computed from the sampled pixel values.
 */
import { contrastRatio, palette } from '../../src/theme/palette';
import { computeScreenRect, screenTypography } from '../../src/scene/arena/screenRect';
import { collectHardware, screenshot } from '../perf/helpers';
import { expect, test } from './fixtures';

interface PixelReport {
  width: number;
  height: number;
  modal: string;
  modalShare: number;
  diffPixelsBetweenFrames: number;
  stripStdDev: number;
  stripDistinctColours: number;
  stripDiffBetweenFrames: number;
  exact: Record<string, number>;
}

/** Decodes two PNG screenshots of the passage rect and measures them in the page. */
async function analyse(
  page: import('@playwright/test').Page,
  a: string,
  b: string,
  stripWidth: number,
  probe: Record<string, string>,
): Promise<PixelReport> {
  return page.evaluate(
    async ({ a, b, stripWidth, probe }) => {
      const load = async (b64: string) => {
        const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
        const bmp = await createImageBitmap(blob);
        const c = new OffscreenCanvas(bmp.width, bmp.height);
        const ctx = c.getContext('2d')!;
        ctx.drawImage(bmp, 0, 0);
        return ctx.getImageData(0, 0, bmp.width, bmp.height);
      };
      const A = await load(a);
      const B = await load(b);
      const hex = (r: number, g: number, bl: number) =>
        '#' + [r, g, bl].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();

      const counts = new Map<number, number>();
      let diff = 0;
      for (let i = 0; i < A.data.length; i += 4) {
        const k = (A.data[i] << 16) | (A.data[i + 1] << 8) | A.data[i + 2];
        counts.set(k, (counts.get(k) ?? 0) + 1);
        if (A.data[i] !== B.data[i] || A.data[i + 1] !== B.data[i + 1] || A.data[i + 2] !== B.data[i + 2]) diff++;
      }
      let modalKey = 0;
      let modalCount = -1;
      for (const [k, n] of counts) if (n > modalCount) [modalKey, modalCount] = [k, n];

      // Text-free strip: the left padding of the passage, full height.
      const strip: number[] = [];
      const stripColours = new Set<number>();
      let stripDiff = 0;
      for (let y = 0; y < A.height; y++) {
        for (let x = 0; x < Math.min(stripWidth, A.width); x++) {
          const i = (y * A.width + x) * 4;
          strip.push(A.data[i], A.data[i + 1], A.data[i + 2]);
          stripColours.add((A.data[i] << 16) | (A.data[i + 1] << 8) | A.data[i + 2]);
          if (A.data[i] !== B.data[i] || A.data[i + 1] !== B.data[i + 1] || A.data[i + 2] !== B.data[i + 2]) stripDiff++;
        }
      }
      const mean = strip.reduce((s, v) => s + v, 0) / Math.max(1, strip.length);
      const variance = strip.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, strip.length);

      const exact: Record<string, number> = {};
      for (const [name, h] of Object.entries(probe)) {
        const n = parseInt(h.slice(1), 16);
        exact[name] = counts.get(n) ?? 0;
      }
      return {
        width: A.width,
        height: A.height,
        modal: hex((modalKey >> 16) & 255, (modalKey >> 8) & 255, modalKey & 255),
        modalShare: modalCount / (A.width * A.height),
        diffPixelsBetweenFrames: diff,
        stripStdDev: Math.sqrt(variance),
        stripDistinctColours: stripColours.size,
        stripDiffBetweenFrames: stripDiff,
        exact,
      };
    },
    { a, b, stripWidth, probe },
  );
}

test('arena overlay sits on the CRT glass and the passage rectangle is pixel-clean', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  const VW = 1920;
  const VH = 1080;
  await page.setViewportSize({ width: VW, height: VH });
  await page.goto('/?scenePreview=arena');
  await expect(page.getByTestId('scene-host').locator('canvas')).toHaveCount(1, { timeout: 20_000 });
  await expect(page.getByTestId('arena-screen')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(3000);

  const hw = await collectHardware(page);
  console.log(`[arena-24.1] renderer: ${hw.gpuRenderer} (software=${hw.softwareRenderer})`);

  // 1. Geometry: the panel is the projected glass.
  const expected = computeScreenRect(VW, VH);
  const panel = (await page.getByTestId('arena-screen').boundingBox())!;
  console.log(`[arena-24.1] expected glass ${JSON.stringify(expected)}; panel ${JSON.stringify(panel)}`);
  expect(Math.abs(panel.x - expected.left)).toBeLessThanOrEqual(1);
  expect(Math.abs(panel.y - expected.top)).toBeLessThanOrEqual(1);
  expect(Math.abs(panel.width - expected.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(panel.height - expected.height)).toBeLessThanOrEqual(1);
  const vars = await page.getByTestId('arena-overlay').evaluate((el) => ({
    x: el.style.getPropertyValue('--arena-screen-x'),
    w: el.style.getPropertyValue('--arena-screen-w'),
  }));
  expect(vars).toEqual({ x: `${expected.left}px`, w: `${expected.width}px` });

  // 2. No filter / blend / transparency on the passage ancestors (real browser computed styles).
  const bad = await page.getByTestId('passage').evaluate((el) => {
    const out: string[] = [];
    for (let n: Element | null = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.filter !== 'none') out.push(`filter ${cs.filter} on ${n.tagName}`);
      if (cs.backdropFilter && cs.backdropFilter !== 'none') out.push(`backdrop-filter on ${n.tagName}`);
      if (cs.mixBlendMode !== 'normal') out.push(`blend ${cs.mixBlendMode} on ${n.tagName}`);
      if (cs.opacity !== '1') out.push(`opacity ${cs.opacity} on ${n.tagName}`);
    }
    return out;
  });
  console.log(`[arena-24.1] ancestor style violations: ${bad.length ? bad.join('; ') : 'none'}`);
  expect(bad).toEqual([]);

  const file = await screenshot(page, 'arena-24.1');
  console.log(`[arena-24.1] screenshot ${file}`);

  // 3. Pixels of the passage rectangle, two frames 150 ms apart.
  const passage = page.getByTestId('passage');
  const a = (await passage.screenshot()).toString('base64');
  await page.waitForTimeout(150);
  const b = (await passage.screenshot()).toString('base64');
  const type = screenTypography(expected.width);
  const probe = { phosphor: palette.accent, cream: palette.text, danger: palette.danger, shadow: palette.shadow };
  const r = await analyse(page, a, b, Math.max(2, type.padPx - 4), probe);
  console.log(`[arena-24.1] passage rect ${r.width}x${r.height}px; font ${type.fontPx}px, ${type.columns} columns`);
  console.log(
    `[arena-24.1] background: modal colour ${r.modal} (${(r.modalShare * 100).toFixed(1)}% of pixels); expected ${palette.shadow}`,
  );
  console.log(
    `[arena-24.1] text-free strip: stddev ${r.stripStdDev.toFixed(3)}, distinct colours ${r.stripDistinctColours}, differing pixels between frames ${r.stripDiffBetweenFrames}`,
  );
  console.log(`[arena-24.1] whole passage rect: differing pixels between two frames ${r.diffPixelsBetweenFrames}`);
  console.log(`[arena-24.1] exact-colour pixel counts: ${JSON.stringify(r.exact)}`);
  const contrast = (c: string) => contrastRatio(c, r.modal);
  console.log(
    `[arena-24.1] contrast vs measured background: phosphor(correct) ${contrast(palette.accent).toFixed(2)}, cream(pending) ${contrast(palette.text).toFixed(2)}, danger(mistake text) ${contrast(palette.danger).toFixed(2)}`,
  );

  expect(r.modal.toUpperCase()).toBe(palette.shadow.toUpperCase());
  expect(r.stripDistinctColours).toBe(1);
  expect(r.stripStdDev).toBe(0);
  expect(r.stripDiffBetweenFrames).toBe(0);
  expect(r.diffPixelsBetweenFrames).toBe(0);
  // Text is painted in its token colours (no tint or grain over it).
  expect(r.exact.phosphor).toBeGreaterThan(50);
  expect(r.exact.cream).toBeGreaterThan(50);
  expect(contrast(palette.accent)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(palette.text)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(palette.danger)).toBeGreaterThanOrEqual(4.5);

  console.log(`[arena-24.1] console/page errors: ${errors.length ? errors.join(' | ') : 'none'}`);
});
