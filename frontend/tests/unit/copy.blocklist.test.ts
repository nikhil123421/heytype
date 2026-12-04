import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as copyModule from '../../src/copy';
import blocklist from '../../src/copy/blocklist.json';

// Req 46.9: no exported copy string and no string literal in src/**/*.tsx contains a blocklist entry.

const ENTRIES: string[] = [...blocklist.headings, ...blocklist.echoes, ...blocklist.vocabulary].map((e) =>
  e.toLowerCase(),
);

/** Files owned by the Shop/Powers/Arena-effects work. They are checked in a later pass (see the todo below). */
const EXCLUDED = [
  `components${sep}powers${sep}`,
  `components${sep}shop${sep}`,
  `pages${sep}ShopPage.tsx`,
  `pages${sep}TypingArenaPage.tsx`,
  `components${sep}arena${sep}EffectOverlay.tsx`,
  `components${sep}arena${sep}EffectStateCue.tsx`,
  `components${sep}arena${sep}PowerCue.tsx`,
];

function hit(text: string): string | null {
  const low = text.toLowerCase();
  return ENTRIES.find((e) => low.includes(e)) ?? null;
}

/** Every string reachable from a module export (strings, arrays, plain objects). Functions are skipped. */
function collectStrings(value: unknown, path: string, out: Array<[string, string]>): void {
  if (typeof value === 'string') out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => collectStrings(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) collectStrings(v, `${path}.${k}`, out);
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx')) out.push(p);
  }
  return out;
}

/**
 * String literals and JSX text of a source file. A small scanner is enough here: it skips
 * comments, collects '...', "..." and `...` bodies, and takes the text between > and < of the
 * code that is left for JSX text.
 */
export function extractLiterals(src: string): string[] {
  const literals: string[] = [];
  let code = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? src.length : end + 2;
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      let body = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\') {
          body += src[j + 1] ?? '';
          j += 2;
        } else {
          // A quote in JSX text (an apostrophe) ends at the line end; treat it as text.
          if (c !== '`' && src[j] === '\n') break;
          body += src[j++];
        }
      }
      if (j < src.length && src[j] === c) {
        literals.push(body);
        code += ' ';
        i = j + 1;
      } else {
        code += c;
        i++;
      }
    } else {
      code += c;
      i++;
    }
  }
  for (const m of code.matchAll(/>([^<>{}]+)</g)) {
    if (/[A-Za-z]{2,}/.test(m[1])) literals.push(m[1].trim());
  }
  return literals;
}

describe('copy blocklist (Req 46.9)', () => {
  it('lists the Requirement 44 headings and the phrases of the user feedback', () => {
    for (const must of [
      'the house',
      'someone is already inside',
      'guest book',
      'sign here',
      'summoning an opponent',
      'the room is full',
      'awaiting a soul',
      'case closed',
      'cursed relics',
      'case files',
      'missing person',
      'survivor',
      'dead air',
      'transmission archived',
      'return to station',
      'enter the crypt',
    ]) {
      expect(ENTRIES, must).toContain(must);
    }
    expect(ENTRIES.length).toBeGreaterThan(30);
    expect(new Set(ENTRIES).size).toBe(ENTRIES.length);
    for (const e of ENTRIES) expect(e).toBe(e.trim());
  });

  it('no string exported from src/copy contains a blocklist entry (case-insensitive)', () => {
    const strings: Array<[string, string]> = [];
    for (const [name, value] of Object.entries(copyModule)) collectStrings(value, name, strings);
    expect(strings.length).toBeGreaterThan(100);
    const bad = strings.filter(([, s]) => hit(s)).map(([p, s]) => `${p}: "${s}" -> ${hit(s)}`);
    expect(bad).toEqual([]);
  });

  it('the matcher is case-insensitive', () => {
    expect(hit('Inside THE HOUSE')).toBe('the house');
    expect(hit('DEAD AIR')).toBe('dead air');
    expect(hit('A quiet page')).toBeNull();
  });

  it('the literal scanner finds strings and JSX text but not comments', () => {
    const lits = extractLiterals(`// the house\nconst a = 'dead air'; /* case closed */\nconst j = <p className="x">Hello there</p>;`);
    expect(lits).toContain('dead air');
    expect(lits).toContain('Hello there');
    expect(lits).not.toContain('the house');
    expect(lits.join('|')).not.toMatch(/case closed/);
  });

  it('no string literal in src/**/*.tsx contains a blocklist entry (Shop and effect files excluded)', () => {
    const root = join(__dirname, '..', '..', 'src');
    const files = walk(root).filter((f) => {
      const rel = relative(root, f);
      return !EXCLUDED.some((x) => rel === x || rel.startsWith(x));
    });
    expect(files.length).toBeGreaterThan(30);
    const bad: string[] = [];
    for (const f of files) {
      for (const lit of extractLiterals(readFileSync(f, 'utf8'))) {
        const h = hit(lit);
        if (h) bad.push(`${relative(root, f)}: "${lit}" -> ${h}`);
      }
    }
    expect(bad).toEqual([]);
  });

  // The excluded files are scanned once the Shop and effect work has landed.
  it.todo('scan src/components/powers, src/components/shop, ShopPage, TypingArenaPage and the effect cues');
});
