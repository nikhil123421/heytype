/**
 * Real-browser check of the Arena (task 25.3; Req 44.7, 44.13, 44.28).
 *
 * Two real browser contexts play a complete private-room Match through the real UI against the real
 * backend (test config overrides: 90 s Match, cheap Powers, 400 starting Coins). One player buys a
 * charge of each Power in the ARMORY and casts them on the other. In every state the test takes
 * screenshots at 1280x800 and 1024x768, checks contrast, the flash rate and that nothing paints over
 * the Passage_Area, and the third-party request log must stay empty.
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

const POWERS = ['FLIP_CURSE', 'DOUBLE_TAP_CURSE', 'FOG_OF_FEAR', 'PHANTOM_FINGERS'] as const;
const NAV_ARMORY = 'ARMORY';

interface StateReport {
  state: string;
  who: string;
  screenshots: string[];
  contrast: { checked: number; failures: unknown[]; indeterminate: number };
  flash: { transitions: number; maxPerSecond: number; elementsObserved: number };
  overlay: { over: unknown[]; beneath: unknown[]; passageFound: boolean };
}

const reports: StateReport[] = [];

async function register(page: Page, username: string): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'TUNE IN' }).click();
  await page.getByLabel('Username').fill(username);
  await page.getByRole('button', { name: 'Enter the crypt' }).click();
  await expect(page.getByRole('button', { name: 'FIND MATCH' })).toBeVisible();
  await expect(page.getByTestId('landing-signal')).toContainText(/SIGNAL DETECTED/);
}

/** The next characters to type: every pending character in the windowed Passage, in order. */
async function pendingText(page: Page): Promise<string> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-testid="passage"] [data-state="pending"]'))
      .map((e) => e.textContent ?? '')
      .join(''),
  );
}

async function typeSome(page: Page, count: number): Promise<void> {
  let left = count;
  while (left > 0) {
    const next = (await pendingText(page)).slice(0, Math.min(4, left));
    if (!next) return;
    await page.keyboard.type(next, { delay: 90 });
    left -= next.length;
    await page.waitForTimeout(120);
  }
}

async function capture(page: Page, who: string, state: string, flashMs = 1500): Promise<StateReport> {
  const shots = await screenshotAtViewports(page, `arena-${state}-${who}`);
  const contrast = await checkContrast(page);
  const flash = await measureFlashRate(page, flashMs);
  const overlay = await checkPassageOverlay(page);
  const report: StateReport = {
    state,
    who,
    screenshots: shots,
    contrast: { checked: contrast.checked, failures: contrast.failures, indeterminate: contrast.indeterminate.length },
    flash: { transitions: flash.transitions, maxPerSecond: flash.maxPerSecond, elementsObserved: flash.elementsObserved },
    overlay: { over: overlay.over, beneath: overlay.beneath, passageFound: overlay.found },
  };
  reports.push(report);
  const tag = `${state}/${who}`;
  expect.soft(contrast.failures, `contrast failures in ${tag}`).toEqual([]);
  expect.soft(flash.maxPerSecond, `luminance transitions per second in ${tag}`).toBeLessThanOrEqual(3);
  if (state !== 'results') {
    expect.soft(overlay.found, `Passage_Area present in ${tag}`).toBe(true);
    expect.soft(overlay.over, `elements painted over the Passage_Area in ${tag}`).toEqual([]);
  }
  return report;
}

test.describe('arena in a real browser', () => {
  test.setTimeout(300_000);

  test('full two-player Match: every state, every Effect, results', async ({ browser, baseURL }) => {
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
      await register(a, uniqueUsername());
      await register(b, uniqueUsername());

      // B buys one charge of each Power in the ARMORY (real purchases through the real UI).
      await b.getByRole('button', { name: NAV_ARMORY, exact: true }).click();
      for (const power of POWERS) {
        const item = b.getByTestId(`shop-item-${power}`);
        await expect(item).toBeVisible();
        await item.getByRole('button', { name: /^Buy for/ }).click();
        await expect(item.getByTestId(`owned-${power}`)).toHaveText('1');
      }
      await b.getByRole('button', { name: 'PLAY', exact: true }).click();

      // Private room: A creates, B joins with the code, both ready.
      await a.getByRole('button', { name: 'CREATE PRIVATE ROOM' }).click();
      const code = (await a.getByLabel('Room code', { exact: true }).textContent())?.trim() ?? '';
      expect(code).toMatch(/^[A-Z0-9]{6}$/);
      await b.locator('input[name="room_code"]').fill(code);
      await b.getByRole('button', { name: 'JOIN ROOM' }).click();
      await expect(b.getByRole('switch')).toBeVisible();
      await a.getByRole('switch').click();
      await b.getByRole('switch').click();

      // COUNTDOWN
      await expect(a.getByTestId('countdown')).toBeVisible({ timeout: 15_000 });
      await expect(b.getByTestId('countdown')).toBeVisible();
      await capture(a, 'A', 'countdown', 600);
      await capture(b, 'B', 'countdown', 600);

      // RACING
      await expect(a.getByTestId('countdown')).toBeHidden({ timeout: 15_000 });
      await expect(a.getByTestId('app-shell')).toHaveAttribute('data-racing', 'true');
      await expect(b.getByTestId('app-shell')).toHaveAttribute('data-racing', 'true');
      await typeSome(a, 24);
      await typeSome(b, 12);
      await capture(a, 'A', 'racing');
      await capture(b, 'B', 'racing'); // caster view: power cards ready, target selector

      // Each Effect, cast by B on A.
      const startedAt = Date.now();
      for (const [i, power] of POWERS.entries()) {
        await expect(b.getByTestId(`power-${power}`)).toHaveAttribute('data-status', 'ready', { timeout: 20_000 });
        await expect(b.getByTestId('target-selector')).toBeVisible();
        await b.keyboard.press(`Alt+${i + 1}`);
        const cue = a.getByTestId(`state-cue-${power}`);
        await expect(cue).toBeVisible({ timeout: 10_000 });
        await expect(a.getByTestId('arena-root')).toHaveAttribute(
          power === 'FLIP_CURSE' ? 'data-flip' : power === 'FOG_OF_FEAR' ? 'data-fog' : power === 'DOUBLE_TAP_CURSE' ? 'data-double-tap' : 'data-phantom',
          'true',
        );
        // Let the 300 ms Flip transition settle, then type so Double Tap arms and Phantom shows its glyph.
        await a.waitForTimeout(500);
        if (power === 'DOUBLE_TAP_CURSE' || power === 'PHANTOM_FINGERS') await typeSome(a, 6);
        await capture(a, 'A', `effect-${power}`);
        if (i === 0) await capture(b, 'B', 'caster-after-cast');
        await expect(cue).toBeHidden({ timeout: 20_000 });
      }
      test.info().annotations.push({ type: 'effects', description: `all four Effects inspected in ${Math.round((Date.now() - startedAt) / 1000)} s` });

      // Last 10 seconds (amber timer).
      await expect(a.getByRole('timer', { name: 'Remaining match time' })).toHaveAttribute('data-low', 'true', { timeout: 90_000 });
      await typeSome(a, 8);
      await capture(a, 'A', 'last-10s');
      await capture(b, 'B', 'last-10s');

      // Results hand-off.
      await expect(a.getByRole('heading', { name: 'Transmission Archived' })).toBeVisible({ timeout: 60_000 });
      await expect(b.getByRole('heading', { name: 'Transmission Archived' })).toBeVisible({ timeout: 30_000 });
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
    await ctxA.close();
    await ctxB.close();
  });
});
