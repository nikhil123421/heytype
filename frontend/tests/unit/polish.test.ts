import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Task 32.2 (Req 44.12, 44.13, 44.26, 46.10, 46.13, 46.14): static guards for the polish pass.
const root = join(__dirname, '..', '..');
const src = join(root, 'src');

function walk(dir: string, exts: RegExp, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, exts, out);
    else if (exts.test(p)) out.push(p);
  }
  return out;
}
const tsx = walk(src, /\.tsx$/);
const code = walk(src, /\.(ts|tsx)$/);
const css = readFileSync(join(src, 'index.css'), 'utf8');

describe('polish: focus rings', () => {
  it('index.css draws a visible outline for every :focus-visible element', () => {
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid/);
  });

  it('no element removes the outline on focus without drawing a replacement ring', () => {
    const bad: string[] = [];
    for (const f of tsx) {
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (!/\bfocus:outline-none\b/.test(line)) return;
          if (/focus-visible:(ring|border|text|outline)/.test(line)) return;
          if (/tabIndex=\{-1\}/.test(line)) return; // programmatic focus target only (skip link)
          bad.push(`${relative(src, f)}:${i + 1}`);
        });
    }
    expect(bad).toEqual([]);
  });
});

describe('polish: reduced motion', () => {
  it('index.css swaps every animation for a single fade under prefers-reduced-motion', () => {
    const m = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(css);
    expect(m).not.toBeNull();
    expect(m![1]).toMatch(/animation-name:\s*hex-fade\s*!important/);
    expect(m![1]).toMatch(/animation-iteration-count:\s*1\s*!important/);
    expect(m![1]).toMatch(/transition-duration:\s*0\.01ms\s*!important/);
  });

  it('no illustration or kit file animates on its own', () => {
    const files = [...walk(join(src, 'illustrations'), /\.tsx$/), ...walk(join(src, 'components', 'kit'), /\.tsx$/)];
    for (const f of files) {
      const text = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(text, relative(src, f)).not.toMatch(/<animate|animateTransform|animation\s*[:=]|animate-/);
    }
  });
});

describe('polish: 1024 px layouts', () => {
  it('the arena keeps a 1024 px minimum width and no fixed width exceeds it', () => {
    expect(readFileSync(join(src, 'theme', 'tailwind.config.ts'), 'utf8')).toMatch(/minWidth:\s*\{\s*app:\s*"1024px"/);
    expect(readFileSync(join(src, 'pages', 'TypingArenaPage.tsx'), 'utf8')).toContain('min-w-app');
    const wide: string[] = [];
    for (const f of tsx) {
      for (const m of readFileSync(f, 'utf8').matchAll(/(?<![-\w])(?:w|min-w)-\[(\d+)px\]/g)) {
        if (Number(m[1]) > 1024) wide.push(`${relative(src, f)}: ${m[0]}`);
      }
    }
    expect(wide).toEqual([]);
  });
});

describe('polish: bundle contents', () => {
  it('has no src/dev directory and no import of one', () => {
    expect(existsSync(join(src, 'dev'))).toBe(false);
    for (const f of code) {
      expect(readFileSync(f, 'utf8'), relative(src, f)).not.toMatch(/from\s+['"][./]*(?:src\/)?dev\//);
    }
  });

  it('makes no request to a host other than the Game_Server (no absolute URL in src except the SVG namespace)', () => {
    const bad: string[] = [];
    for (const f of code) {
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          const urls = line.match(/https?:\/\/[^\s'"`)]+/g) ?? [];
          for (const u of urls) {
            if (u === 'http://www.w3.org/2000/svg') continue;
            if (/^https?:\/\/localhost:8000$/.test(u) && relative(src, f) === 'config.ts') continue;
            if (/^\s*(\*|\/\/)/.test(line)) continue; // comment
            bad.push(`${relative(src, f)}:${i + 1} ${u}`);
          }
        });
    }
    expect(bad).toEqual([]);
  });

  it('keeps every Original_Art illustration source at 40 KB or less', () => {
    for (const f of walk(join(src, 'illustrations'), /\.tsx?$/)) {
      expect(statSync(f).size, relative(src, f)).toBeLessThanOrEqual(40 * 1024);
    }
  });
});
