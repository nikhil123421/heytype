// Requirements 46.2, 46.3, 46.4, 46.10, 46.12: original art only, fonts-only credits.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { EMBLEM_GEOMETRY } from '../../src/illustrations'

const root = path.resolve(__dirname, '..', '..')
const credits = readFileSync(path.join(root, 'ASSET_CREDITS.md'), 'utf8')
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  dependencies: Record<string, string>
}
const fontPackages = Object.keys(pkg.dependencies).filter((n) => n.startsWith('@fontsource/')).sort()

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(path.join(dir, e.name)) : [path.join(dir, e.name)],
  )
}

describe('ASSET_CREDITS.md', () => {
  it('lists exactly the installed @fontsource packages, each with a license', () => {
    const rows = credits
      .split(/\r?\n/)
      .filter((l) => /^\|\s*@fontsource\//.test(l))
      .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))
    expect(rows.map((r) => r[0]).sort()).toEqual(fontPackages)
    for (const r of rows) expect(r[2], r[0]).toMatch(/OFL-1\.1/)
  })

  it('states that all illustrations are original work and credits no photograph', () => {
    expect(credits).toMatch(/original HEYTYPE work/i)
    expect(credits).not.toMatch(/pexels|unsplash|poly ?haven|photographer|\.avif|\.webp/i)
  })
})

describe('no photograph pipeline (Req 46.2)', () => {
  it('has no public/images, scripts/images or photo manifest', () => {
    expect(existsSync(path.join(root, 'public', 'images'))).toBe(false)
    expect(existsSync(path.join(root, 'scripts', 'images'))).toBe(false)
    expect(existsSync(path.join(root, 'src', 'theme', 'images.ts'))).toBe(false)
  })

  it('ships no raster image under public/ or src/', () => {
    const raster = [...listFiles(path.join(root, 'public')), ...listFiles(path.join(root, 'src'))].filter((f) =>
      /\.(avif|webp|jpe?g|png|gif)$/i.test(f),
    )
    expect(raster).toEqual([])
  })
})

describe('original art files (Req 46.10)', () => {
  it('keeps every illustration source and the favicon at 40 KB or less', () => {
    const files = [
      ...listFiles(path.join(root, 'src', 'illustrations')),
      path.join(root, 'public', 'favicon.svg'),
    ]
    expect(files.length).toBeGreaterThan(8)
    for (const f of files) expect(statSync(f).size, f).toBeLessThanOrEqual(40 * 1024)
  })

  it('draws the favicon from the same geometry as EmblemMark and links it in index.html', () => {
    const favicon = readFileSync(path.join(root, 'public', 'favicon.svg'), 'utf8')
    for (const g of Object.values(EMBLEM_GEOMETRY)) expect(favicon).toContain(g)
    expect(readFileSync(path.join(root, 'index.html'), 'utf8')).toContain('href="/favicon.svg"')
  })
})
