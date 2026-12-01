/**
 * Measurement helpers for the e2e and perf projects (task 23.8, Req 44.5, 44.6).
 *
 * Numbers taken on a software renderer (SwiftShader) are labelled as such and are
 * NOT representative of the Reference_Hardware.
 */
import type { Page } from '@playwright/test';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PERF_DIR = path.resolve(__dirname);
export const SCREENSHOT_DIR = path.join(PERF_DIR, 'screenshots');
export const REPORT_PATH = process.env.PERF_REPORT_PATH
  ? path.resolve(process.env.PERF_REPORT_PATH)
  : path.join(PERF_DIR, 'REPORT.md');

// ---------------------------------------------------------------------------
// Statistics

export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function summarize(values: readonly number[]): { n: number; p50: number; p95: number; max: number } {
  const s = [...values].sort((a, b) => a - b);
  return { n: s.length, p50: percentile(s, 50), p95: percentile(s, 95), max: s.length ? s[s.length - 1] : NaN };
}

// ---------------------------------------------------------------------------
// UI helpers

export function uniqueUsername(): string {
  // 7 + 8 = 15 chars; backend limit is 16. The e2e_ui_ prefix is what cleanup_players.py deletes.
  return `e2e_ui_${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}`;
}

/** Registers a new player through the real UI and waits for the signed-in landing page. */
export async function registerPlayer(page: Page, name: string = uniqueUsername()): Promise<string> {
  await page.goto('/');
  await page.getByRole('button', { name: 'TUNE IN' }).click();
  await page.getByLabel('Username').fill(name);
  await page.getByRole('button', { name: 'Enter the crypt' }).click();
  await page.getByTestId('landing-coins').waitFor({ state: 'visible', timeout: 20_000 });
  return name;
}

/** Full-page screenshot into tests/perf/screenshots/<name>.png; returns the path. */
export async function screenshot(page: Page, name: string): Promise<string> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const file = path.join(SCREENSHOT_DIR, `${name.replace(/[^\w.-]+/g, '_')}.png`);
  await page.screenshot({ path: file });
  return file;
}

// ---------------------------------------------------------------------------
// Frame-time sampling

export interface FrameStats {
  frames: number;
  durationMs: number;
  medianMs: number;
  p95Ms: number;
  medianFps: number;
  /** 5th percentile fps = fps equivalent of the 95th percentile frame time. */
  p5Fps: number;
}

/**
 * Samples requestAnimationFrame deltas in the page for `ms` milliseconds.
 * This measures the page's frame cadence (the sampler itself keeps rAF running even when
 * the Canvas uses a demand frameloop), so it reflects compositor and main-thread load.
 */
export async function sampleFrameTimes(page: Page, ms: number): Promise<FrameStats> {
  const deltas = await page.evaluate(
    (duration) =>
      new Promise<number[]>((resolve) => {
        const out: number[] = [];
        let last = performance.now();
        const start = last;
        const tick = (now: number) => {
          out.push(now - last);
          last = now;
          if (now - start >= duration) resolve(out);
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    ms,
  );
  const sorted = [...deltas].sort((a, b) => a - b);
  const medianMs = percentile(sorted, 50);
  const p95Ms = percentile(sorted, 95);
  return {
    frames: deltas.length,
    durationMs: ms,
    medianMs,
    p95Ms,
    medianFps: 1000 / medianMs,
    p5Fps: 1000 / p95Ms,
  };
}

// ---------------------------------------------------------------------------
// Key-to-DOM latency

export interface KeyLatency {
  n: number;
  misses: number;
  p50: number;
  p95: number;
  max: number;
  samples: number[];
}

/**
 * Presses `n` real keys with page.keyboard and measures, inside the page, the time from the
 * capture-phase keydown to the first DOM mutation under `selector` (default: the arena passage).
 * Keys that cause no mutation within `waitMs` are counted as misses.
 *
 * `keys` is cycled; use letters that the typing arena accepts. Focus must already be where
 * the game expects it (the helper does not click anything).
 */
export async function sampleKeyLatency(
  page: Page,
  n: number,
  opts: { selector?: string; keys?: string[]; waitMs?: number; gapMs?: number } = {},
): Promise<KeyLatency> {
  const { selector = '[data-testid="passage"]', keys = ['a'], waitMs = 150, gapMs = 20 } = opts;

  await page.evaluate((sel) => {
    const w = window as unknown as { __keyLat?: { t0: number | null; samples: number[]; stop: () => void } };
    w.__keyLat?.stop();
    const state = { t0: null as number | null, samples: [] as number[], stop: () => {} };
    const target = document.querySelector(sel);
    if (!target) throw new Error(`sampleKeyLatency: no element matches ${sel}`);
    const onKey = () => {
      state.t0 = performance.now();
    };
    window.addEventListener('keydown', onKey, true);
    const mo = new MutationObserver(() => {
      if (state.t0 !== null) {
        state.samples.push(performance.now() - state.t0);
        state.t0 = null;
      }
    });
    mo.observe(target, { subtree: true, childList: true, characterData: true, attributes: true });
    state.stop = () => {
      window.removeEventListener('keydown', onKey, true);
      mo.disconnect();
    };
    w.__keyLat = state;
  }, selector);

  let misses = 0;
  for (let i = 0; i < n; i++) {
    const before = await page.evaluate(() => (window as unknown as { __keyLat: { samples: unknown[] } }).__keyLat.samples.length);
    await page.keyboard.press(keys[i % keys.length]);
    const got = await page
      .waitForFunction(
        (b) => (window as unknown as { __keyLat: { samples: unknown[] } }).__keyLat.samples.length > b,
        before,
        { timeout: waitMs, polling: 'raf' },
      )
      .then(() => true)
      .catch(() => false);
    if (!got) misses++;
    await page.waitForTimeout(gapMs);
  }

  const samples = await page.evaluate(() => {
    const s = (window as unknown as { __keyLat: { samples: number[]; stop: () => void } }).__keyLat;
    s.stop();
    return s.samples;
  });
  return { n, misses, ...summarize(samples), samples };
}

// ---------------------------------------------------------------------------
// Hardware info and the report

export interface HardwareInfo {
  cpu: string;
  cores: number;
  ramGb: number;
  os: string;
  gpuRenderer: string;
  browser: string;
  resolution: string;
  deviceMemory: string;
  softwareRenderer: boolean;
}

export async function collectHardware(page: Page): Promise<HardwareInfo> {
  const inPage = await page.evaluate(() => {
    let renderer = 'WebGL2 unavailable';
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    }
    return {
      renderer,
      width: window.innerWidth,
      height: window.innerHeight,
      dpr: window.devicePixelRatio,
      deviceMemory: String((navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 'n/a'),
    };
  });
  const cpus = os.cpus();
  const browser = page.context().browser();
  return {
    cpu: cpus[0]?.model.trim() ?? 'unknown',
    cores: cpus.length,
    ramGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    os: `${os.type()} ${os.release()} (${os.arch()})`,
    gpuRenderer: inPage.renderer,
    browser: `${browser?.browserType().name() ?? 'chromium'} ${browser?.version() ?? ''}`.trim(),
    resolution: `${inPage.width}x${inPage.height} @ DPR ${inPage.dpr}`,
    deviceMemory: inPage.deviceMemory,
    softwareRenderer: /swiftshader|llvmpipe|software|basic render/i.test(inPage.renderer),
  };
}

const REPORT_HEADER = `# DEAD AIR measurement report

Targets (Requirement 44.5, 44.6), valid only when measured on the Reference_Hardware
(mid-range laptop, integrated GPU) at 1080p with the HIGH Quality_Tier in a real browser:

| Metric | Target |
|---|---|
| Arena frame rate, median over a 60 s Match | >= 50 fps |
| Arena frame rate, 5th percentile | >= 30 fps |
| Added key-to-DOM latency, p95, DEAD_AIR minus Classic_View (\`?renderer=2d\`) | < 4 ms |

Runs on a software renderer (SwiftShader, llvmpipe) are labelled and are NOT representative of the
Reference_Hardware; they only prove that the harness and the functional path work.

## Reference_Hardware

| Field | Value |
|---|---|
| Model | _fill in_ |
| CPU | _fill in_ |
| GPU | _fill in_ |
| RAM | _fill in_ |
| OS | _fill in_ |
| Browser version | _fill in_ |
| Display resolution | 1920x1080 |

## Runs
`;

export interface RunEntry {
  title: string;
  hardware: HardwareInfo;
  tier?: string;
  frames?: FrameStats;
  latency?: KeyLatency;
  /** p95 key latency of the Classic_View baseline run, to compute the added latency. */
  baselineLatencyP95?: number;
  notes?: string[];
}

const f = (v: number, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : 'n/a');

/** Appends one run section to REPORT.md (creates the file with the template when missing). */
export function writeReport(entry: RunEntry, file: string = REPORT_PATH): string {
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, REPORT_HEADER);
  } else if (!readFileSync(file, 'utf8').includes('## Runs')) {
    appendFileSync(file, '\n## Runs\n');
  }
  const h = entry.hardware;
  const lines: string[] = [
    '',
    `### ${entry.title} (${new Date().toISOString()})`,
    '',
    h.softwareRenderer
      ? '> **SOFTWARE RENDERER. NOT REPRESENTATIVE of the Reference_Hardware. Does not count toward Req 44.5 / 44.6.**'
      : '> Hardware renderer. Counts toward Req 44.5 / 44.6 only if this machine is the recorded Reference_Hardware.',
    '',
    '| Field | Value |',
    '|---|---|',
    `| CPU | ${h.cpu} (${h.cores} logical) |`,
    `| GPU / renderer | ${h.gpuRenderer} |`,
    `| RAM | ${h.ramGb} GB (navigator.deviceMemory: ${h.deviceMemory}) |`,
    `| OS | ${h.os} |`,
    `| Browser | ${h.browser} |`,
    `| Resolution | ${h.resolution} |`,
    `| Quality_Tier | ${entry.tier ?? 'n/a'} |`,
  ];
  if (entry.frames) {
    const fr = entry.frames;
    lines.push(
      `| Frames sampled | ${fr.frames} over ${fr.durationMs} ms |`,
      `| Median fps (target >= 50) | ${f(fr.medianFps)} ${fr.medianFps >= 50 ? 'PASS' : 'FAIL'} |`,
      `| 5th percentile fps (target >= 30) | ${f(fr.p5Fps)} ${fr.p5Fps >= 30 ? 'PASS' : 'FAIL'} |`,
      `| Frame time median / p95 | ${f(fr.medianMs, 2)} / ${f(fr.p95Ms, 2)} ms |`,
    );
  }
  if (entry.latency) {
    const l = entry.latency;
    lines.push(`| Key-to-DOM latency p50 / p95 / max | ${f(l.p50, 2)} / ${f(l.p95, 2)} / ${f(l.max, 2)} ms (n=${l.n}, misses=${l.misses}) |`);
    if (entry.baselineLatencyP95 !== undefined) {
      const added = l.p95 - entry.baselineLatencyP95;
      lines.push(`| Added p95 vs Classic_View (target < 4 ms) | ${f(added, 2)} ms ${added < 4 ? 'PASS' : 'FAIL'} |`);
    }
  }
  for (const n of entry.notes ?? []) lines.push('', `- ${n}`);
  lines.push('');
  appendFileSync(file, lines.join('\n'));
  return file;
}
