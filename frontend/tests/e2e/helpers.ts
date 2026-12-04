/**
 * Playwright helpers for real-browser verification (Req 44.28, task 24.7):
 * screenshots at 1280x800 and 1024x768, contrast of computed colors, flash rate, third-party
 * request log, and unique `e2e_` usernames (deleted by global teardown).
 */
import type { BrowserContext, Page, Request, Response } from '@playwright/test';
import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SCREENSHOT_DIR = path.join(HERE, 'screenshots');

export const VIEWPORTS = [
  { name: '1280x800', width: 1280, height: 800 },
  { name: '1024x768', width: 1024, height: 768 },
] as const;

/** `e2e_ui_` + 8 hex = 15 chars (backend limit 16). The `e2e_` prefix is what cleanup deletes. */
export function uniqueUsername(): string {
  return `e2e_ui_${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}`;
}

// ---------------------------------------------------------------------------
// Screenshots

/**
 * Captures `name` at every required viewport into tests/e2e/screenshots/<name>@<WxH>.png
 * (gitignored) and restores the original viewport. Returns the file paths.
 */
export async function screenshotAtViewports(page: Page, name: string, opts: { fullPage?: boolean } = {}): Promise<string[]> {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const original = page.viewportSize();
  const files: string[] = [];
  try {
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      // Let layout and any resize-driven effects settle (two frames).
      await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      const file = path.join(SCREENSHOT_DIR, `${name.replace(/[^\w.-]+/g, '_')}@${vp.name}.png`);
      await page.screenshot({ path: file, fullPage: opts.fullPage ?? false });
      files.push(file);
    }
  } finally {
    if (original) await page.setViewportSize(original);
  }
  return files;
}

// ---------------------------------------------------------------------------
// Contrast of computed colors (WCAG 2.x)

export interface ContrastFailure {
  selector: string;
  text: string;
  ratio: number;
  required: number;
  color: string;
  background: string;
  fontSizePx: number;
  fontWeight: number;
}

export interface ContrastReport {
  checked: number;
  failures: ContrastFailure[];
  /** Text over a background image or gradient: the ratio cannot be computed from colors alone. */
  indeterminate: { selector: string; text: string }[];
}

/**
 * Walks every visible text node, composites the computed text color (with ancestor opacity) over the
 * effective opaque background of its ancestors, and flags ratios below 4.5:1 (3:1 for large text:
 * >= 24 px, or >= 18.66 px and bold). Strict: callers decide whether a failure is soft.
 */
export async function checkContrast(page: Page, scope?: string): Promise<ContrastReport> {
  return page.evaluate((scopeSel) => {
    type RGBA = [number, number, number, number];
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    const ctx = cv.getContext('2d', { willReadFrequently: true })!;
    const cache = new Map<string, RGBA>();
    const toRGBA = (css: string): RGBA => {
      const hit = cache.get(css);
      if (hit) return hit;
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data; // premultiplied-free for fillRect on cleared canvas
      // Recover straight alpha: fillRect on a transparent canvas stores premultiplied then unpremultiplies.
      const v: RGBA = [d[0], d[1], d[2], d[3] / 255];
      cache.set(css, v);
      return v;
    };
    const over = (top: RGBA, bottom: RGBA): RGBA => {
      const a = top[3] + bottom[3] * (1 - top[3]);
      if (a === 0) return [0, 0, 0, 0];
      const c = (i: number) => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / a;
      return [c(0), c(1), c(2), a];
    };
    const lin = (u: number) => {
      const s = u / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const lum = (c: RGBA) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
    const sel = (el: Element): string => {
      const parts: string[] = [];
      let cur: Element | null = el;
      while (cur && cur !== document.documentElement && parts.length < 4) {
        const id = cur.getAttribute('data-testid');
        parts.unshift(id ? `[data-testid="${id}"]` : cur.tagName.toLowerCase() + (cur.classList[0] ? `.${cur.classList[0]}` : ''));
        if (id) break;
        cur = cur.parentElement;
      }
      return parts.join(' > ');
    };
    const rgb = (c: RGBA) => `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;

    const root = scopeSel ? document.querySelector(scopeSel) : document.body;
    const out: ContrastReport = { checked: 0, failures: [], indeterminate: [] };
    if (!root) return out;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? '').trim();
      const el = n.parentElement;
      if (!text || !el || seen.has(el)) continue;
      if (['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName)) continue;
      // WCAG 1.4.3 exempts text in inactive (disabled) user interface components.
      if (el.closest('button:disabled, input:disabled, select:disabled, textarea:disabled, fieldset:disabled')) continue;
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1 || cs.display === 'none' || cs.visibility === 'hidden') continue;
      // Effective opacity and backdrop walk.
      let opacity = 1;
      let hidden = false;
      let bg: RGBA = [0, 0, 0, 0];
      let imageBg = false;
      for (let a: Element | null = el; a; a = a.parentElement) {
        const s = getComputedStyle(a);
        const o = parseFloat(s.opacity);
        opacity *= o;
        if (o === 0) hidden = true;
      }
      if (hidden || opacity === 0) continue;
      // Backdrop: composite ancestor backgrounds from the element upward until opaque.
      const layers: RGBA[] = [];
      for (let a: Element | null = el; a; a = a.parentElement) {
        const s = getComputedStyle(a);
        if (s.backgroundImage !== 'none') imageBg = true;
        const c = toRGBA(s.backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] >= 1) break;
      }
      bg = [255, 255, 255, 1]; // browser canvas default
      for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg);
      const fgRaw = toRGBA(cs.color);
      // Text opacity: color alpha times element/ancestor opacity (the opacity of the element's own
      // subtree applies to the text but not to the backdrop that lives outside it).
      const fg = over([fgRaw[0], fgRaw[1], fgRaw[2], fgRaw[3] * opacity], bg);
      const l1 = lum(fg);
      const l2 = lum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const size = parseFloat(cs.fontSize);
      const weight = parseInt(cs.fontWeight, 10) || 400;
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      const required = large ? 3 : 4.5;
      seen.add(el);
      if (imageBg) {
        out.indeterminate.push({ selector: sel(el), text: text.slice(0, 40) });
        continue;
      }
      out.checked++;
      if (ratio < required) {
        out.failures.push({
          selector: sel(el),
          text: text.slice(0, 40),
          ratio: Math.round(ratio * 100) / 100,
          required,
          color: rgb(fg),
          background: rgb(bg),
          fontSizePx: size,
          fontWeight: weight,
        });
      }
    }
    return out;
  }, scope ?? null);
}

// ---------------------------------------------------------------------------
// Flash rate

export interface FlashReport {
  durationMs: number;
  /** Elements with a running animation or transition that were sampled. */
  elementsObserved: number;
  /** Luminance transitions (monotone swings of at least `threshold` of relative luminance). */
  transitions: number;
  /** Highest number of transitions inside any 1 s window. */
  maxPerSecond: number;
  threshold: number;
}

/**
 * Samples every animated or transitioning element on each animation frame for `durationMs`,
 * tracks its rendered relative luminance (own background, else text color, scaled by ancestor
 * opacity and composited over the ancestor backdrop), and counts luminance transitions: a
 * transition is a monotone swing of at least 0.1 (WCAG general flash threshold); a direction
 * reversal starts a new one. Returns the busiest 1 s window.
 */
export async function measureFlashRate(page: Page, durationMs = 3000, threshold = 0.1): Promise<FlashReport> {
  return page.evaluate(
    ({ ms, thr }) =>
      new Promise<FlashReport>((resolve) => {
        type RGBA = [number, number, number, number];
        const cv = document.createElement('canvas');
        cv.width = cv.height = 1;
        const ctx = cv.getContext('2d', { willReadFrequently: true })!;
        const cache = new Map<string, RGBA>();
        const toRGBA = (css: string): RGBA => {
          const hit = cache.get(css);
          if (hit) return hit;
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = '#000';
          ctx.fillStyle = css;
          ctx.fillRect(0, 0, 1, 1);
          const d = ctx.getImageData(0, 0, 1, 1).data;
          const v: RGBA = [d[0], d[1], d[2], d[3] / 255];
          cache.set(css, v);
          return v;
        };
        const over = (t: RGBA, b: RGBA): RGBA => {
          const a = t[3] + b[3] * (1 - t[3]);
          if (a === 0) return [0, 0, 0, 0];
          const c = (i: number) => (t[i] * t[3] + b[i] * b[3] * (1 - t[3])) / a;
          return [c(0), c(1), c(2), a];
        };
        const lin = (u: number) => {
          const s = u / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        const lum = (c: RGBA) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
        const backdrop = (el: Element): RGBA => {
          const layers: RGBA[] = [];
          for (let a: Element | null = el.parentElement; a; a = a.parentElement) {
            const c = toRGBA(getComputedStyle(a).backgroundColor);
            if (c[3] > 0) layers.push(c);
            if (c[3] >= 1) break;
          }
          let bg: RGBA = [255, 255, 255, 1];
          for (let i = layers.length - 1; i >= 0; i--) bg = over(layers[i], bg);
          return bg;
        };
        const luminanceOf = (el: Element): number => {
          const cs = getComputedStyle(el);
          let opacity = 1;
          for (let a: Element | null = el; a; a = a.parentElement) opacity *= parseFloat(getComputedStyle(a).opacity);
          const own = toRGBA(cs.backgroundColor);
          const base = own[3] > 0 ? own : toRGBA(cs.color);
          const shown = over([base[0], base[1], base[2], base[3] * opacity], backdrop(el));
          return lum(shown);
        };

        interface Track { ref: number; ext: number; dir: -1 | 0 | 1 }
        const tracks = new Map<Element, Track>();
        const stamps: number[] = [];
        const start = performance.now();
        const sample = (now: number) => {
          const targets = new Set<Element>();
          for (const anim of document.getAnimations()) {
            const t = (anim.effect as KeyframeEffect | null)?.target;
            if (t instanceof Element) targets.add(t);
          }
          for (const el of targets) {
            const L = luminanceOf(el);
            const tr = tracks.get(el);
            if (!tr) {
              tracks.set(el, { ref: L, ext: L, dir: 0 });
              continue;
            }
            if (tr.dir === 0) {
              if (Math.abs(L - tr.ref) >= thr) {
                tr.dir = L > tr.ref ? 1 : -1;
                tr.ext = L;
                stamps.push(now);
              }
            } else if (tr.dir === 1) {
              if (L > tr.ext) tr.ext = L;
              else if (tr.ext - L >= thr) {
                tr.dir = -1;
                tr.ext = L;
                stamps.push(now);
              }
            } else {
              if (L < tr.ext) tr.ext = L;
              else if (L - tr.ext >= thr) {
                tr.dir = 1;
                tr.ext = L;
                stamps.push(now);
              }
            }
          }
          if (now - start >= ms) {
            let max = 0;
            for (let i = 0, j = 0; i < stamps.length; i++) {
              while (stamps[i] - stamps[j] >= 1000) j++;
              max = Math.max(max, i - j + 1);
            }
            resolve({ durationMs: ms, elementsObserved: tracks.size, transitions: stamps.length, maxPerSecond: max, threshold: thr });
          } else requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      }),
    { ms: durationMs, thr: threshold },
  );
}

// ---------------------------------------------------------------------------
// Third-party requests

const RASTER_EXT = /\.(jpe?g|png|gif|webp|avif|bmp|ico|tiff?)$/i;

/** Records every request whose host is not localhost / 127.0.0.1 (data:, blob:, about: ignored). */
export class ThirdPartyLog {
  readonly external: string[] = [];
  readonly all: string[] = [];
  /** Every request of resource type `image` (data: URLs are not requests and never appear). */
  readonly images: string[] = [];
  /**
   * Raster image requests other than the self-hosted, credited photographs under /images/
   * (by response content type, or by file extension).
   */
  readonly rasterImages: string[] = [];

  attach(context: BrowserContext): void {
    const isOwnPhoto = (url: string) => new URL(url).pathname.startsWith('/images/');
    context.on('request', (req: Request) => {
      this.record(req.url());
      if (req.resourceType() === 'image') {
        this.images.push(req.url());
        if (RASTER_EXT.test(new URL(req.url()).pathname) && !isOwnPhoto(req.url())) this.rasterImages.push(req.url());
      }
    });
    context.on('response', (res: Response) => {
      const type = res.headers()['content-type'] ?? '';
      if (/^image\/(jpeg|png|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)/i.test(type) && !isOwnPhoto(res.url()) && !this.rasterImages.includes(res.url())) {
        this.rasterImages.push(res.url());
      }
    });
  }

  record(rawUrl: string): void {
    let u: URL;
    try {
      u = new URL(rawUrl);
    } catch {
      return;
    }
    if (['data:', 'blob:', 'about:'].includes(u.protocol)) return;
    this.all.push(rawUrl);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && u.hostname !== '::1') this.external.push(rawUrl);
  }
}

// ---------------------------------------------------------------------------
// Passage_Area overlay check (Req 44.7)

export interface OverlayHit {
  selector: string;
  position: string;
  zIndex: string;
  rect: { x: number; y: number; w: number; h: number };
}

export interface PassageOverlayReport {
  found: boolean;
  passage: { x: number; y: number; w: number; h: number } | null;
  /** Positioned elements that paint ABOVE the Passage_Area at a sampled point inside the overlap. */
  over: OverlayHit[];
  /** Positioned elements whose box intersects the Passage_Area but is painted beneath it (informational). */
  beneath: OverlayHit[];
}

/**
 * Finds every visible fixed/absolute/sticky element whose box intersects the Passage_Area and decides
 * whether it paints over it: each candidate is temporarily made hit-testable (pointer-events auto, so
 * the pointer-events:none grain and vignette are included) and `elementsFromPoint` is compared with
 * the stacking position of the Passage_Area at sample points inside the intersection.
 */
export async function checkPassageOverlay(page: Page, passageSelector = '[data-testid="passage"]'): Promise<PassageOverlayReport> {
  return page.evaluate((sel) => {
    const passage = document.querySelector(sel);
    const out: PassageOverlayReport = { found: false, passage: null, over: [], beneath: [] };
    if (!passage) return out;
    out.found = true;
    const pr = passage.getBoundingClientRect();
    out.passage = { x: pr.x, y: pr.y, w: pr.width, h: pr.height };
    const describe = (el: Element): string => {
      const id = el.getAttribute('data-testid');
      if (id) return `[data-testid="${id}"]`;
      return el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? `.${el.className.split(/\s+/)[0]}` : '');
    };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      if (el === passage || passage.contains(el) || el.contains(passage)) continue;
      const cs = getComputedStyle(el);
      if (!['fixed', 'absolute', 'sticky'].includes(cs.position)) continue;
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      let opacity = 1;
      for (let a: Element | null = el; a; a = a.parentElement) opacity *= parseFloat(getComputedStyle(a).opacity);
      if (opacity === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 1 && r.height <= 1) continue; // sr-only
      const x1 = Math.max(r.left, pr.left, 0);
      const y1 = Math.max(r.top, pr.top, 0);
      const x2 = Math.min(r.right, pr.right, vw);
      const y2 = Math.min(r.bottom, pr.bottom, vh);
      if (x2 - x1 < 1 || y2 - y1 < 1) continue;
      const hit: OverlayHit = {
        selector: describe(el),
        position: cs.position,
        zIndex: cs.zIndex,
        rect: { x: r.x, y: r.y, w: r.width, h: r.height },
      };
      const el2 = el as HTMLElement;
      const prev = el2.style.pointerEvents;
      el2.style.pointerEvents = 'auto';
      // Inset by 12 px so rounded corners (hit-testing follows border-radius) are not sampled.
      const m = Math.min(12, (x2 - x1) / 2, (y2 - y1) / 2);
      const pts: [number, number][] = [
        [(x1 + x2) / 2, (y1 + y2) / 2],
        [x1 + m, y1 + m],
        [x2 - m, y1 + m],
        [x1 + m, y2 - m],
        [x2 - m, y2 - m],
      ];
      let over = false;
      for (const [px, py] of pts) {
        const stack = document.elementsFromPoint(px, py);
        const ic = stack.findIndex((e) => el.contains(e));
        const ip = stack.findIndex((e) => passage.contains(e));
        // ip < 0 means the point is not on painted Passage_Area at all (inconclusive), not an overlay.
        if (ic >= 0 && ip >= 0 && ic < ip) {
          over = true;
          break;
        }
      }
      el2.style.pointerEvents = prev;
      (over ? out.over : out.beneath).push(hit);
    }
    return out;
  }, passageSelector);
}

// ---------------------------------------------------------------------------
// ASSET_CREDITS.md consistency (Req 46.10, 46.12)

const FRONTEND_DIR = path.resolve(HERE, '..', '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

export interface CreditsReport {
  /** Raster/binary image files found under src/ or public/ (must be empty: all art is inline SVG). */
  rasterFiles: string[];
  /** Files under public/ that ASSET_CREDITS.md does not name. */
  uncreditedPublicFiles: string[];
  /** @fontsource packages in package.json that the credits table lacks, or lists with another version. */
  fontMismatches: string[];
  /** Credits-table packages that package.json does not depend on. */
  staleCredits: string[];
}

/** Compares ASSET_CREDITS.md with the files shipped in public/ + src/ and the @fontsource dependencies. */
export function checkAssetCredits(): CreditsReport {
  const credits = readFileSync(path.join(FRONTEND_DIR, 'ASSET_CREDITS.md'), 'utf8');
  const pkg = JSON.parse(readFileSync(path.join(FRONTEND_DIR, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
  // Self-hosted, credited photographs live in public/images; any other raster file is unexpected.
  const photosDir = path.join(FRONTEND_DIR, 'public', 'images');
  const rasterFiles = [...walk(path.join(FRONTEND_DIR, 'src')), ...walk(path.join(FRONTEND_DIR, 'public'))]
    .filter((f) => RASTER_EXT.test(f) && !f.startsWith(photosDir))
    .map((f) => path.relative(FRONTEND_DIR, f));
  const uncreditedPublicFiles = walk(path.join(FRONTEND_DIR, 'public'))
    .map((f) => path.basename(f))
    .filter((n) => n !== '.gitkeep' && !credits.includes(n));

  const rows = new Map<string, string>();
  for (const m of credits.matchAll(/^\|\s*(@fontsource\/[\w-]+)\s*\|\s*([\w.]+)\s*\|/gm)) rows.set(m[1], m[2]);
  const deps = Object.keys(pkg.dependencies ?? {}).filter((d) => d.startsWith('@fontsource/'));
  const fontMismatches: string[] = [];
  for (const dep of deps) {
    const installed = (JSON.parse(readFileSync(path.join(FRONTEND_DIR, 'node_modules', dep, 'package.json'), 'utf8')) as { version: string }).version;
    if (rows.get(dep) !== installed) fontMismatches.push(`${dep}: credits ${rows.get(dep) ?? 'missing'}, installed ${installed}`);
  }
  const staleCredits = [...rows.keys()].filter((r) => !deps.includes(r));
  return { rasterFiles, uncreditedPublicFiles, fontMismatches, staleCredits };
}
