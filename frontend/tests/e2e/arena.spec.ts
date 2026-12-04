/**
 * Real-browser check of the Arena (task 25.3, updated for the ten-Power roster in task 47.1;
 * Req 44.7, 44.13, 44.28, 45.6, 45.8, 45.13, 45.39).
 *
 * Two real browser contexts play a complete private-room Match through the real UI against the real
 * backend (test config overrides: 90 s Match, cheap Powers, short Effects, 2 s cooldown, 400 starting
 * Coins). Both players buy Powers in the ARMORY and pick a Loadout in the Lobby:
 *   B: SHADOW_FLICKER, MIRROR_CURSE, SUDDEN_SHIFT, BLOOD_TAX   (all Offensive_Powers)
 *   A: EXORCISM, IRON_WILL, BACKSPACE_BAN                      (two Self_Powers and one Offensive_Power)
 * The Powers are cast with 1..4 (Loadout order) in a sequence that shows every new Effect state:
 * Shadow Flicker, Mirror Curse, Backspace Ban (cast by A on B), Iron Will blocking a cast, Blood Tax
 * and the Exorcism cleanse, then Sudden Shift. In every state the test takes screenshots at 1280x800
 * and 1024x768, checks contrast, the flash rate and that nothing paints over the Passage_Area (Shadow
 * Flicker's mask and the Mirror transform alter the Passage_Area by definition and are excluded), and
 * the third-party request log (including images) must stay empty.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import {
  SCREENSHOT_DIR,
  ThirdPartyLog,
  checkContrast,
  checkPassageOverlay,
  measureFlashRate,
  screenshotAtViewports,
  uniqueUsername,
} from './helpers';
import { buyPowers, pickLoadout, registerPlayer, typeSome } from './flows';

const LOADOUT_A = ['EXORCISM', 'IRON_WILL', 'BACKSPACE_BAN'] as const;
const LOADOUT_B = ['SHADOW_FLICKER', 'MIRROR_CURSE', 'SUDDEN_SHIFT', 'BLOOD_TAX'] as const;

interface StateReport {
  state: string;
  who: string;
  screenshots: string[];
  contrast: { checked: number; failures: unknown[]; indeterminate: number };
  flash: { transitions: number; maxPerSecond: number; elementsObserved: number };
  overlay: { over: unknown[]; beneath: unknown[]; passageFound: boolean; ignored: string[] };
}

const reports: StateReport[] = [];

/**
 * `ignoreOver`: selectors of elements that alter the Passage_Area by definition (the Shadow Flicker
 * mask). `skipOverlay`: skip the overlay assertion (Mirror Curse flips the Passage box itself).
 */
async function capture(
  page: Page,
  who: string,
  state: string,
  opts: { flashMs?: number; ignoreOver?: string[]; skipOverlay?: boolean; notArena?: boolean } = {},
): Promise<StateReport> {
  const shots = await screenshotAtViewports(page, `arena-${state}-${who}`);
  const contrast = await checkContrast(page);
  const flash = await measureFlashRate(page, opts.flashMs ?? 1200);
  const overlay = await checkPassageOverlay(page);
  const ignore = opts.ignoreOver ?? [];
  const over = overlay.over.filter((o) => !ignore.includes(o.selector));
  const report: StateReport = {
    state,
    who,
    screenshots: shots,
    contrast: { checked: contrast.checked, failures: contrast.failures, indeterminate: contrast.indeterminate.length },
    flash: { transitions: flash.transitions, maxPerSecond: flash.maxPerSecond, elementsObserved: flash.elementsObserved },
    overlay: { over, beneath: overlay.beneath, passageFound: overlay.found, ignored: opts.skipOverlay ? ['(all)'] : ignore },
  };
  reports.push(report);
  const tag = `${state}/${who}`;
  expect.soft(contrast.failures, `contrast failures in ${tag}`).toEqual([]);
  expect.soft(flash.maxPerSecond, `luminance transitions per second in ${tag}`).toBeLessThanOrEqual(3);
  if (state !== 'results' && !opts.notArena) {
    expect.soft(overlay.found, `Passage_Area present in ${tag}`).toBe(true);
    if (!opts.skipOverlay) expect.soft(over, `elements painted over the Passage_Area in ${tag}`).toEqual([]);
  }
  return report;
}

/** Waits until the card is ready and presses its 1..4 slot shortcut (slot = position in the Loadout). */
async function cast(page: Page, power: string, slot: number): Promise<void> {
  await expect(page.getByTestId(`power-${power}`)).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
  await page.keyboard.press(`${slot}`);
}

test.describe('arena in a real browser', () => {
  test.setTimeout(300_000);

  test('full two-player Match: Loadouts, every new Effect state, results', async ({ browser, baseURL }) => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const logA = new ThirdPartyLog();
    const logB = new ThirdPartyLog();
    const ctxA = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 800 } });
    const ctxB = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 800 } });
    logA.attach(ctxA);
    logB.attach(ctxB);
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    const consoleErrors: string[] = [];
    for (const [n, p] of [['A', a], ['B', b]] as const) {
      p.on('pageerror', (e) => consoleErrors.push(`${n}: ${e.message}`));
    }

    try {
      await registerPlayer(a, uniqueUsername());
      await registerPlayer(b, uniqueUsername());

      // Both buy their Powers in the ARMORY (real purchases through the real UI).
      await buyPowers(a, LOADOUT_A);
      await buyPowers(b, LOADOUT_B, { SUDDEN_SHIFT: 2 }); // one charge is spent on the Ward-blocked cast

      // Private room: A creates, B joins with the code; both pick a Loadout in the Lobby, then ready.
      await a.getByRole('button', { name: 'CREATE PRIVATE ROOM' }).click();
      const codeEl = a.getByLabel('Room code', { exact: true });
      await expect(codeEl).toHaveText(/^\s*[A-Z0-9]{6}\s*$/, { timeout: 15_000 });
      const code = (await codeEl.textContent())?.trim() ?? '';
      await b.locator('input[name="room_code"]').fill(code);
      await b.getByRole('button', { name: 'JOIN ROOM' }).click();
      await expect(b.getByRole('switch')).toBeVisible();

      await expect(a.getByTestId('loadout-count')).toContainText('0 of 4 chosen');
      await pickLoadout(a, LOADOUT_A);
      await pickLoadout(b, LOADOUT_B);
      await capture(a, 'A', 'lobby-loadout', { notArena: true, flashMs: 600 });
      await a.getByRole('switch').click();
      await b.getByRole('switch').click();

      // COUNTDOWN
      await expect(a.getByTestId('countdown')).toBeVisible({ timeout: 15_000 });
      await expect(b.getByTestId('countdown')).toBeVisible();
      await capture(a, 'A', 'countdown', { flashMs: 600 });
      await capture(b, 'B', 'countdown', { flashMs: 600 });

      // RACING: the power bars show the Loadout Snapshots in 1..4 order and fit without scrolling.
      await expect(a.getByTestId('countdown')).toBeHidden({ timeout: 15_000 });
      await expect(a.getByTestId('app-shell')).toHaveAttribute('data-racing', 'true');
      await expect(b.getByTestId('app-shell')).toHaveAttribute('data-racing', 'true');
      await expect(a.getByTestId('power-bar').locator('[data-testid^="power-"][data-status]')).toHaveCount(LOADOUT_A.length);
      await expect(b.getByTestId('power-bar').locator('[data-testid^="power-"][data-status]')).toHaveCount(LOADOUT_B.length);
      for (const [i, p] of LOADOUT_B.entries()) {
        await expect(b.getByTestId(`power-${p}`)).toContainText(`${i + 1}`);
      }
      for (const vp of [{ width: 1280, height: 800 }, { width: 1024, height: 768 }]) {
        await b.setViewportSize(vp);
        const fits = await b.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight);
        expect.soft(fits, `arena fits without scroll at ${vp.width}x${vp.height}`).toBe(true);
      }
      await b.setViewportSize({ width: 1280, height: 800 });
      await typeSome(a, 20);
      await typeSome(b, 12);
      await capture(a, 'A', 'racing');
      await capture(b, 'B', 'racing'); // caster view: target selector, four cards

      const startedAt = Date.now();

      // 1. SHADOW_FLICKER (B 1): the dark mask with a lit circle around the caret.
      await cast(b, 'SHADOW_FLICKER', 1);
      await expect(a.getByTestId('state-cue-SHADOW_FLICKER')).toHaveText('Shadow', { timeout: 10_000 });
      await expect(a.getByTestId('arena-root')).toHaveAttribute('data-shadow', 'true');
      await expect(a.getByTestId('shadow-mask')).toBeVisible();
      await a.waitForTimeout(400); // the 300 ms fade-in
      await typeSome(a, 3);
      await capture(a, 'A', 'effect-SHADOW_FLICKER', { ignoreOver: ['[data-testid="shadow-mask"]'] });
      await capture(b, 'B', 'caster-after-cast', { flashMs: 600 });
      await expect(a.getByTestId('state-cue-SHADOW_FLICKER')).toBeHidden({ timeout: 20_000 });
      await expect(a.getByTestId('shadow-mask')).toHaveCount(0, { timeout: 5_000 });

      // 2. MIRROR_CURSE (B 2): the Passage box is mirrored.
      await cast(b, 'MIRROR_CURSE', 2);
      await expect(a.getByTestId('state-cue-MIRROR_CURSE')).toBeVisible({ timeout: 10_000 });
      await expect(a.getByTestId('arena-root')).toHaveAttribute('data-mirror', 'true');
      await a.waitForTimeout(500);
      await capture(a, 'A', 'effect-MIRROR_CURSE', { skipOverlay: true });
      await expect(a.getByTestId('state-cue-MIRROR_CURSE')).toBeHidden({ timeout: 20_000 });

      // 3. BACKSPACE_BAN (A 3, an Offensive_Power from the other seat): "Backspace sealed" on B.
      await cast(a, 'BACKSPACE_BAN', 3);
      await expect(b.getByTestId('state-cue-BACKSPACE_BAN')).toHaveText('Backspace sealed', { timeout: 10_000 });
      await typeSome(b, 4);
      await capture(b, 'B', 'effect-BACKSPACE_BAN');
      await expect(b.getByTestId('state-cue-BACKSPACE_BAN')).toBeHidden({ timeout: 20_000 });

      // 4. IRON_WILL (A 2, a Self_Power: no target): "Ward up", then it blocks B's next cast.
      await cast(a, 'IRON_WILL', 2);
      await expect(a.getByTestId('state-cue-IRON_WILL')).toHaveText('Ward up', { timeout: 10_000 });
      await capture(a, 'A', 'effect-IRON_WILL-ward', { flashMs: 800 });
      await cast(b, 'SUDDEN_SHIFT', 3);
      await expect(b.getByTestId('power-message')).toContainText('Blocked', { timeout: 10_000 });
      await expect(a.getByTestId('state-cue-IRON_WILL')).toBeHidden({ timeout: 10_000 });
      await expect(a.getByTestId('state-cue-SUDDEN_SHIFT')).toHaveCount(0);
      await capture(b, 'B', 'iron-will-block-notice', { flashMs: 600 });

      // 5. BLOOD_TAX (B 4) shows its cue on A; EXORCISM (A 1, instant Self_Power) cleanses it.
      await cast(b, 'BLOOD_TAX', 4);
      await expect(a.getByTestId('state-cue-BLOOD_TAX')).toBeVisible({ timeout: 10_000 });
      await capture(a, 'A', 'effect-BLOOD_TAX', { flashMs: 800 });
      await cast(a, 'EXORCISM', 1);
      await expect(a.getByTestId('power-message')).toContainText('Exorcism cleansed 1 curse', { timeout: 10_000 });
      await expect(a.getByTestId('state-cue-BLOOD_TAX')).toBeHidden({ timeout: 10_000 });
      await capture(a, 'A', 'exorcism-cleanse', { flashMs: 800 });

      // 6. SUDDEN_SHIFT (B 3, the Ward is gone): some letters must be capitals.
      await cast(b, 'SUDDEN_SHIFT', 3);
      await expect(a.getByTestId('state-cue-SUDDEN_SHIFT')).toBeVisible({ timeout: 10_000 });
      await a.waitForTimeout(300);
      await typeSome(a, 6);
      await capture(a, 'A', 'effect-SUDDEN_SHIFT');
      test.info().annotations.push({ type: 'effects', description: `all new Effect states inspected in ${Math.round((Date.now() - startedAt) / 1000)} s` });

      // Last 10 seconds (amber timer).
      await expect(a.getByRole('timer', { name: 'Remaining match time' })).toHaveAttribute('data-low', 'true', { timeout: 90_000 });
      await typeSome(a, 8);
      await capture(a, 'A', 'last-10s');
      await capture(b, 'B', 'last-10s');

      // Results hand-off.
      await expect(a.getByRole('heading', { name: 'Page closed' })).toBeVisible({ timeout: 60_000 });
      await expect(b.getByRole('heading', { name: 'Page closed' })).toBeVisible({ timeout: 30_000 });
      await expect(a.getByTestId('match-duration')).toBeVisible();
      await capture(a, 'A', 'results');
      await capture(b, 'B', 'results');
    } finally {
      writeFileSync(path.join(SCREENSHOT_DIR, 'arena-report.json'), JSON.stringify(reports, null, 2));
      for (const r of reports) {
        test.info().annotations.push({
          type: `state ${r.state}/${r.who}`,
          description: `contrast ${r.contrast.checked} checked/${r.contrast.failures.length} failed/${r.contrast.indeterminate} indeterminate; flash max ${r.flash.maxPerSecond}/s; over ${r.overlay.over.length}, beneath ${r.overlay.beneath.length}`,
        });
      }
    }

    expect(consoleErrors, 'uncaught page errors').toEqual([]);
    expect(logA.external, 'third-party requests (A)').toEqual([]);
    expect(logB.external, 'third-party requests (B)').toEqual([]);
    expect(logA.rasterImages, 'raster image requests (A)').toEqual([]);
    expect(logB.rasterImages, 'raster image requests (B)').toEqual([]);
    await ctxA.close();
    await ctxB.close();
  });
});
