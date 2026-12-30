import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (f: string) => readFileSync(f, 'utf8')

describe('preview stays out of search indexing', () => {
  it('robots.txt disallows everything for every crawler', () => {
    const t = read('public/robots.txt')
    expect(t).toMatch(/^User-agent:\s*\*\s*$/m)
    expect(t).toMatch(/^Disallow:\s*\/\s*$/m)
    expect(t).not.toMatch(/^Allow:/m)
    expect(t).not.toMatch(/Sitemap:/i)
  })
  it('_headers sends noindex, nofollow for every path', () => {
    const t = read('public/_headers')
    expect(t).toMatch(/^\/\*\s*$/m)
    expect(t).toMatch(/X-Robots-Tag:\s*noindex,\s*nofollow/i)
    expect(t).toMatch(/Referrer-Policy:\s*no-referrer/i)
    expect(t).toMatch(/X-Content-Type-Options:\s*nosniff/i)
  })
  it('_redirects only rewrites the three app routes to index.html with 200, no external redirects', () => {
    const lines = read('public/_redirects').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    expect(lines.length).toBeGreaterThan(0)
    for (const l of lines) {
      const [from, to, code] = l.split(/\s+/)
      expect(from, l).toMatch(/^\/(d\/\*|site\/\*|builder)$/)
      expect(to, l).toBe('/index.html')
      expect(code, l).toBe('200')
    }
    expect(lines.map((l) => l.split(/\s+/)[0]!).sort()).toEqual(['/builder', '/d/*', '/site/*'])
  })
  it('index.html carries a noindex robots meta and no sitemap or canonical link', () => {
    const t = read('index.html')
    expect(t).toMatch(/<meta name="robots" content="noindex, nofollow">/)
    expect(t).not.toMatch(/rel="canonical"|sitemap/i)
  })
  it('public/ holds only the indexing files and the two fake sample logos', () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]))
    expect(walk('public').sort()).toEqual([
      'public/_headers',
      'public/_redirects',
      'public/demo-assets/sample-kitchen-bath-plano/logo.svg',
      'public/demo-assets/sample-pinecrest-austin/logo.svg',
      'public/robots.txt',
    ])
    // third-party images: bundled logos must be self-contained SVG with no external references
    for (const f of walk('public/demo-assets')) expect(read(f)).not.toMatch(/https?:\/\/(?!www\.w3\.org)/)
  })
  const dist = existsSync('dist/index.html')
  it.skipIf(!dist)('built dist/ copies the same indexing files and noindex meta (runs only after a local build)', () => {
    expect(read('dist/robots.txt')).toBe(read('public/robots.txt'))
    expect(read('dist/_headers')).toBe(read('public/_headers'))
    expect(read('dist/_redirects')).toBe(read('public/_redirects'))
    expect(read('dist/index.html')).toMatch(/name="robots" content="noindex, nofollow"/)
  })
})

describe('source has no submission paths', () => {
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]))
  it('no fetch/XHR/beacon/WebSocket/mailto/form action/method=post in src or index.html', () => {
    for (const f of [...walk('src').filter((x) => x.endsWith('.ts')), 'index.html']) {
      const t = read(f)
      expect(t, f).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|mailto:|<form[^>]+action=|method=["']?post/i)
    }
  })
  it('every submit handler in src calls preventDefault', () => {
    const t = walk('src').filter((x) => x.endsWith('.ts')).map(read).join('\n')
    const handlers = t.match(/addEventListener\('submit'[\s\S]{0,80}/g) ?? []
    expect(handlers.length).toBeGreaterThan(0)
    for (const h of handlers) expect(h).toMatch(/preventDefault/)
    for (const m of t.match(/onsubmit="[^"]*"/g) ?? []) expect(m).toContain('preventDefault')
  })
})
