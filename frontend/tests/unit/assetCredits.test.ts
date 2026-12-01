// Requirements 44.9, 44.10, 44.27: photographs are local, credited, and match the manifest.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { images, IMAGE_SIZES } from '../../src/theme/images'

const root = path.resolve(__dirname, '..', '..')
const imagesDir = path.join(root, 'public', 'images')
const credits = readFileSync(path.join(root, 'ASSET_CREDITS.md'), 'utf8')

const rows = credits
  .split(/\r?\n/)
  .filter((l) => /^\|\s*[\w-]+\.(avif|webp)\s*\|/.test(l))
  .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))

const files = readdirSync(imagesDir).sort()

describe('ASSET_CREDITS.md and public/images', () => {
  it('credits every file and lists nothing else', () => {
    const credited = rows.map((r) => r[0]).sort()
    expect(new Set(credited).size).toBe(credited.length)
    expect(credited).toEqual(files)
  })

  it('records source URL, photographer, license and date for each file', () => {
    expect(rows.length).toBeGreaterThan(0)
    for (const [file, url, photographer, license, date] of rows) {
      expect(url, file).toMatch(/^https:\/\/(www\.pexels\.com\/photo\/\d+\/|unsplash\.com\/photos\/[\w-]+)$/)
      expect(photographer, file).not.toBe('')
      expect(license, file).toMatch(/^(Pexels|Unsplash) License$/)
      expect(date, file).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  })

  it('lists no removed or Poly Haven asset', () => {
    expect(credits).not.toMatch(/poly\s?haven|polyhaven|\.glb|\.gltf|\.hdr/i)
  })

  it('has only AVIF and WebP files', () => {
    for (const f of files) expect(f).toMatch(/\.(avif|webp)$/)
  })

  it('keeps every 1920 px file at 300 KB or less', () => {
    for (const f of files.filter((n) => n.includes('-1920.'))) {
      expect(statSync(path.join(imagesDir, f)).size, f).toBeLessThanOrEqual(300 * 1024)
    }
  })
})

describe('image manifest', () => {
  const urlsOf = (set: string) => set.split(',').map((s) => s.trim().split(' ')[0])

  it('references only existing files and covers all of them', () => {
    const referenced = new Set<string>()
    for (const [name, img] of Object.entries(images)) {
      for (const set of [img.avif, img.webp]) {
        const urls = urlsOf(set)
        expect(urls.length, name).toBe(IMAGE_SIZES.length)
        for (const u of urls) referenced.add(u)
      }
      referenced.add(img.src)
    }
    for (const u of referenced) {
      expect(u.startsWith('/images/'), u).toBe(true)
      expect(existsSync(path.join(imagesDir, u.slice('/images/'.length))), u).toBe(true)
    }
    expect([...referenced].map((u) => u.slice('/images/'.length)).sort()).toEqual(files)
  })
})
