// Requirement 44.16: no runtime request to a third-party asset host.
// Scans src/, public/, index.html and (when present) dist/ instead of running a build.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..', '..');
const TEXT_EXT = /\.(ts|tsx|js|mjs|css|html|json|svg|md|glsl)$/;

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

const FORBIDDEN_HOSTS = [
  'polyhaven.com',
  'polyhaven.org',
  'ambientcg.com',
  'ambientcg.net',
  'quaternius.com',
  'kenney.nl',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'googleapis.com',
  'gstatic.com',
  'cdn.jsdelivr.net',
  'unpkg.com',
  'cdnjs.cloudflare.com',
  'githack.com',
  'raw.githubusercontent.com',
  'market-assets.fra1.cdn.digitaloceanspaces.com',
];

function read(files: string[]) {
  return files
    .filter((f) => TEXT_EXT.test(f))
    .map((f) => ({ file: path.relative(root, f), text: fs.readFileSync(f, 'utf8') }));
}

const srcFiles = read(walk(path.join(root, 'src')));
const publicFiles = read(walk(path.join(root, 'public')));
const indexHtml = read([path.join(root, 'index.html')].filter((f) => fs.existsSync(f)));
const distFiles = read(walk(path.join(root, 'dist')));

describe('no third-party asset host', () => {
  it('scans a non-empty source tree', () => {
    expect(srcFiles.length).toBeGreaterThan(20);
  });

  it.each([
    ['src', srcFiles],
    ['public', publicFiles],
    ['index.html', indexHtml],
    ['dist (if built)', distFiles],
  ])('%s references no forbidden asset host', (_name, files) => {
    for (const { file, text } of files) {
      for (const host of FORBIDDEN_HOSTS) {
        expect(text.includes(host), `${file} references ${host}`).toBe(false);
      }
    }
  });
});
