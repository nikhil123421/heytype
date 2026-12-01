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
  'threejs.org',
  'pmndrs.github.io',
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

  it('src/scene contains no absolute URL other than the SVG namespace', () => {
    const urls: string[] = [];
    for (const { file, text } of srcFiles) {
      if (!file.split(path.sep).join('/').startsWith('src/scene/')) continue;
      for (const m of text.matchAll(/https?:\/\/[^\s'"`)<>]+/g)) {
        if (m[0].startsWith('http://www.w3.org/')) continue;
        urls.push(`${file}: ${m[0]}`);
      }
    }
    // Comments may cite licence pages; code must not. Only fail on non-comment lines.
    const code = urls.filter((u) => {
      const [file, url] = [u.slice(0, u.indexOf(': ')), u.slice(u.indexOf(': ') + 2)];
      const text = srcFiles.find((s) => s.file === file)!.text;
      return text.split('\n').some((l) => l.includes(url) && !/^\s*(\/\/|\*|\/\*)/.test(l));
    });
    expect(code).toEqual([]);
  });

  it('does not use drei helpers that fetch from a CDN by default', () => {
    for (const { file, text } of srcFiles) {
      if (!file.split(path.sep).join('/').startsWith('src/scene/')) continue;
      const code = text
        .split('\n')
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .join('\n');
      // Environment presets load HDRIs from a CDN.
      expect(/<Environment[\s>/]/.test(code), `${file} uses <Environment>`).toBe(false);
      expect(/\bEnvironment\s*[,}].*from\s+['"]@react-three\/drei/.test(code), `${file} imports Environment`).toBe(false);
      // drei <Text> fetches a default font from a CDN.
      expect(/<Text[\s>/]/.test(code), `${file} uses drei <Text>`).toBe(false);
      expect(/\bText\b[^;]*from\s+['"]@react-three\/drei/.test(code), `${file} imports drei Text`).toBe(false);
      expect(/\bText3D\b|\buseFont\b/.test(code), `${file} uses a font loader`).toBe(false);
    }
  });

  it('loads GLB models with Draco disabled and from the local /assets path', () => {
    const models = srcFiles.find((s) => s.file.split(path.sep).join('/') === 'src/scene/kit/models.tsx')!;
    expect(models.text).toContain('useGLTF(modelUrl(id), false)');
    expect(models.text).toContain('useGLTF.preload(modelUrl(id), false)');
    expect(models.text).toContain('assets/models/');
    const uses = srcFiles.flatMap((s) => (s.text.match(/useGLTF(\.preload)?\(/g) ?? []).map(() => s.file));
    for (const f of uses) expect(f.split(path.sep).join('/')).toBe('src/scene/kit/models.tsx');
  });
});
