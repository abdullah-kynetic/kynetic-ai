import { describe, expect, it } from 'vitest'
import kb from '../src/prospects/sample-kitchen-bath-plano.json'
import pine from '../src/prospects/sample-pinecrest-austin.json'
import { CORE_MODULES, DEFAULT_MODULES, NEUTRAL_COLORS, parseProspect, resolveModules, safeUrl } from '../src/schema'

const ok = (raw: unknown) => {
  const r = parseProspect(raw)
  expect(r.ok).toBe(true)
  return r
}

describe('schema validation', () => {
  it('accepts both sample prospects with no issues', () => {
    expect(ok(kb).issues).toEqual([])
    expect(ok(pine).issues).toEqual([])
  })
  it('rejects non-objects and bad slugs', () => {
    for (const bad of [null, 'x', 5, [], {}, { slug: 'Has Caps' }, { slug: '../etc' }, { slug: '' }]) {
      const r = parseProspect(bad)
      expect(r.ok).toBe(false)
      expect(r.prospect).toBeNull()
    }
  })
  it('notes wrong types and falls back instead of throwing', () => {
    const r = ok({ slug: 'a', business: { name: 5, rating: 'high', review_count: -3, service_area: 'x' }, gap: [] })
    expect(r.prospect!.business.name).toBe('Your business')
    expect(r.prospect!.business.rating).toBeNull()
    expect(r.prospect!.business.review_count).toBeNull()
    expect(r.prospect!.business.service_area).toEqual([])
    expect(r.issues.length).toBeGreaterThan(3)
  })
  it('rating above 5 is dropped', () => {
    expect(ok({ slug: 'a', business: { rating: 7 } }).prospect!.business.rating).toBeNull()
  })
  it('hides a gap estimate that is reversed or has one end missing', () => {
    const rev = ok({ slug: 'a', gap: { estimate_low: 9, estimate_high: 3 } }).prospect!.gap
    expect([rev.estimate_low, rev.estimate_high]).toEqual([null, null])
    const half = ok({ slug: 'a', gap: { estimate_low: 9 } }).prospect!.gap
    expect([half.estimate_low, half.estimate_high]).toEqual([null, null])
  })
  it('warns when an estimate has no sources', () => {
    const r = ok({ slug: 'a', gap: { estimate_low: 1, estimate_high: 2 } })
    expect(r.issues.some((i) => i.path === 'gap.sources')).toBe(true)
  })
  it('keeps the estimate label even when the file leaves it blank', () => {
    expect(ok({ slug: 'a' }).prospect!.gap.estimate_basis).toMatch(/Estimate only/)
  })
  it('drops unsafe links', () => {
    expect(safeUrl('javascript:alert(1)')).toBe('')
    expect(safeUrl('//evil.example/x.png')).toBe('')
    expect(safeUrl('http://insecure.example')).toBe('')
    expect(safeUrl('/demo-assets/a/logo.svg')).toBe('/demo-assets/a/logo.svg')
    expect(safeUrl('https://example.com/a.png')).toBe('https://example.com/a.png')
    const r = ok({ slug: 'a', business: { logo_url: 'javascript:alert(1)', project_photos: ['https://ok.example/p.jpg', 'data:text/html;base64,AAAA'] } })
    expect(r.prospect!.business.logo_url).toBe('')
    expect(r.prospect!.business.project_photos).toEqual(['https://ok.example/p.jpg'])
  })
  it('validates competitor dates and skips empty ads', () => {
    const r = ok({ slug: 'a', competitor: { longest_running_ad_start: 'soon', ads: [{}, { headline: 'x' }, 7] } })
    expect(r.prospect!.competitor.longest_running_ad_start).toBe('')
    expect(r.prospect!.competitor.ads).toHaveLength(1)
  })
})

describe('fallbacks never borrow another prospect', () => {
  it('an empty prospect has none of either sample\'s values', () => {
    const empty = JSON.stringify(ok({ slug: 'blank' }).prospect)
    for (const s of [kb, pine]) {
      for (const v of [s.business.name, s.business.city, s.business.phone_display, s.business.owner_full_name, s.competitor.name, s.business.colors.accent === '#d9662a' ? 'zzz' : s.business.colors.accent]) {
        if (v) expect(empty).not.toContain(v)
      }
    }
  })
  it('falls back to the neutral brand colors', () => {
    const r = ok({ slug: 'a', business: { colors: { primary: 'red', accent: '#zzz' } } })
    expect(r.prospect!.business.colors.primary).toBe(NEUTRAL_COLORS.primary)
    expect(r.prospect!.business.colors.accent).toBe(NEUTRAL_COLORS.accent)
  })
  it('expands 3-digit hex and lowercases', () => {
    expect(ok({ slug: 'a', business: { colors: { accent: '#ABC' } } }).prospect!.business.colors.accent).toBe('#aabbcc')
  })
  it('uses text for the logo when no logo is given', () => {
    const b = ok({ slug: 'a', business: { name: 'Acme Remodel' } }).prospect!.business
    expect(b.logo_url).toBe('')
    expect(b.logo_fallback_text).toBe('Acme Remodel')
  })
  it('derives the owner first name from the full name', () => {
    expect(ok({ slug: 'a', business: { owner_full_name: 'Marcus Example' } }).prospect!.business.owner_first_name).toBe('Marcus')
  })
})

describe('module selection', () => {
  const p = ok(kb).prospect!
  it('uses the modules list by default', () => {
    expect(resolveModules(p, null)).toEqual(['speed_to_lead', 'quote_follow_up', 'reactivation'])
  })
  it('?show overrides the list for 1, 2, 3 or all', () => {
    expect(resolveModules(p, 'competitor_ads')).toEqual(['competitor_ads'])
    expect(resolveModules(p, 'instant_quote,review_requests')).toEqual(['instant_quote', 'review_requests'])
    expect(resolveModules(p, 'a,speed_to_lead,speed_to_lead,morning_dashboard,reactivation')).toEqual(['speed_to_lead', 'morning_dashboard', 'reactivation'])
    expect(resolveModules(p, 'all')).toEqual(CORE_MODULES)
  })
  it('all excludes the full SEO add-on, but it can be asked for by name', () => {
    expect(resolveModules(p, 'all')).not.toContain('full_seo')
    expect(resolveModules(p, 'speed_to_lead,full_seo')).toContain('full_seo')
  })
  it('ignores a show list with no valid names', () => {
    expect(resolveModules(p, 'nope,also-nope')).toEqual(p.modules)
  })
  it('defaults when a file lists no valid modules', () => {
    const q = ok({ slug: 'a', modules: ['bogus'] })
    expect(q.prospect!.modules).toEqual(DEFAULT_MODULES)
    expect(q.issues.some((i) => i.path === 'modules')).toBe(true)
  })
  it('"all" in a file means every core module', () => {
    expect(ok({ slug: 'a', modules: 'all' }).prospect!.modules).toEqual(CORE_MODULES)
  })
})
