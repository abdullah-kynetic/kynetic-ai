import { beforeEach, describe, expect, it } from 'vitest'
import { renderDemo, screens } from '../src/app'
import { gapCalc } from '../src/gap'
import { brandVars, contrast, readableOn } from '../src/brand'
import { BUNDLED, fromB64, loadProspect, toB64 } from '../src/data'
import { REGISTRY } from '../src/modules'
import { quoteRange } from '../src/modules/tools'
import { mountRoomPreview } from '../src/modules/tools'
import { renderSite } from '../src/site'
import { CORE_MODULES, MODULE_IDS, parseProspect } from '../src/schema'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const P = (slug: string) => BUNDLED[slug]!.prospect!
const KB = 'sample-kitchen-bath-plano'
const PINE = 'sample-pinecrest-austin'

beforeEach(() => {
  document.body.innerHTML = ''
  location.hash = ''
})

describe('bundled prospects', () => {
  it('loads both samples', () => {
    expect(Object.keys(BUNDLED).sort()).toEqual([PINE, KB].sort())
    expect(P(KB).meta.is_sample && P(PINE).meta.is_sample).toBe(true)
  })
  it('unknown slug gives nothing, never a default prospect', () => {
    expect(loadProspect('missing', null)).toBeNull()
  })
  it('a ?data payload only applies to its own slug', () => {
    const raw = { slug: 'custom-one', business: { name: 'Custom One' } }
    expect(loadProspect('custom-one', toB64(JSON.stringify(raw)))?.prospect?.business.name).toBe('Custom One')
    expect(loadProspect(KB, toB64(JSON.stringify(raw)))?.prospect?.business.name).toBe('Sample Kitchen & Bath')
    expect(loadProspect('custom-one', 'not-base64!!')).toBeNull()
  })
  it('base64 round-trips unicode', () => {
    const s = '{"n":"Café Remodel é ñ — ★"}'
    expect(fromB64(toB64(s))).toBe(s)
  })
})

describe('branding', () => {
  it('writes each prospect\'s own colors', () => {
    expect(brandVars(P(KB))).toContain('--brand-accent:#d9662a')
    expect(brandVars(P(PINE))).toContain('--brand-accent:#e0a526')
    expect(brandVars(P(PINE))).toContain('--brand-primary:#12403a')
  })
  it('picks readable text on the brand colors', () => {
    expect(readableOn('#12403a')).toBe('#ffffff')
    expect(readableOn('#e0a526')).toBe('#14100c')
    expect(readableOn('#d9662a')).toBe('#14100c')
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0)
    for (const s of [KB, PINE]) {
      const c = P(s).business.colors
      expect(contrast(c.primary, readableOn(c.primary))).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c.accent, readableOn(c.accent))).toBeGreaterThanOrEqual(4.5)
    }
  })
  it('renders the prospect brand from the first screen and nothing of the other', () => {
    const a = renderDemo(P(KB), null, false).root
    document.body.appendChild(a)
    expect(a.getAttribute('style')).toContain('#d9662a')
    expect(a.textContent).toContain('Welcome, Dana')
    expect(a.textContent).toContain('Sample Kitchen & Bath')
    expect(a.textContent).not.toContain('Pinecrest')
    expect(a.textContent).not.toContain('Marcus')
    document.body.innerHTML = ''
    const b = renderDemo(P(PINE), null, false).root
    expect(b.getAttribute('style')).toContain('#e0a526')
    expect(b.textContent).toContain('Welcome, Marcus')
    expect(b.textContent).not.toContain('Dana')
    expect(b.textContent).not.toContain('Plano')
  })
  it('shows a text logo when no logo is set, and a fallback span next to a logo image', () => {
    const p = parseProspect({ slug: 'no-logo', business: { name: 'No Logo Co' } }).prospect!
    const el = renderDemo(p, null, false).root
    expect(el.querySelector('.logo img')).toBeNull()
    expect(el.querySelector('.logo-text')?.textContent).toBe('No Logo Co')
    const withLogo = renderDemo(P(KB), null, false).root
    expect(withLogo.querySelector('.logo img')).not.toBeNull()
    expect(withLogo.querySelector('.logo-fb .logo-text')?.textContent).toBe('Sample Kitchen & Bath')
  })
  it('escapes hostile text from the JSON', () => {
    const p = parseProspect({ slug: 'x', business: { name: '<img src=x onerror=alert(1)>', city: '"><script>1</script>' } }).prospect!
    const el = renderDemo(p, 'speed_to_lead', false).root
    document.body.appendChild(el)
    expect(el.querySelector('img[onerror]')).toBeNull()
    expect(el.querySelector('script')).toBeNull()
    expect(el.textContent).toContain('<img src=x onerror=alert(1)>')
  })
})

describe('module selection in the page', () => {
  const navIds = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.nav-i')].map((a) => a.dataset.s)
  it('shows overview plus only the listed systems', () => {
    expect(navIds(renderDemo(P(KB), null, false).root)).toEqual(['overview', 'speed_to_lead', 'quote_follow_up', 'reactivation'])
  })
  it('?show gives 1, 2, 3 or all systems', () => {
    expect(navIds(renderDemo(P(KB), 'reactivation', false).root)).toEqual(['overview', 'reactivation'])
    expect(navIds(renderDemo(P(KB), 'reactivation,instant_quote', false).root)).toHaveLength(3)
    expect(navIds(renderDemo(P(KB), 'a,b,c', false).root)).toEqual(['overview', 'speed_to_lead', 'quote_follow_up', 'reactivation'])
    expect(navIds(renderDemo(P(PINE), 'all', false).root)).toHaveLength(1 + CORE_MODULES.length)
  })
  it('opens the module named in the hash and swaps screens', () => {
    location.hash = '#competitor_ads'
    const el = renderDemo(P(KB), 'speed_to_lead,competitor_ads', false).root
    expect(el.querySelector('#screen h1')?.textContent).toContain('Competitor ad teardown')
    expect(el.querySelector('.nav-i.on')?.getAttribute('data-s')).toBe('competitor_ads')
  })
  it('loom mode adds the big-screen class and step controls', () => {
    const el = renderDemo(P(KB), null, true).root
    expect(el.classList.contains('loom')).toBe(true)
    expect(el.querySelector('.loom-bar')).not.toBeNull()
    expect((el.querySelector('#prev') as HTMLButtonElement).disabled).toBe(true)
    ;(el.querySelector('#next') as HTMLButtonElement).click()
    expect(location.hash).toBe('#speed_to_lead')
  })
})

describe('every module renders for both prospects', () => {
  for (const slug of [KB, PINE]) {
    for (const id of MODULE_IDS) {
      it(`${slug} / ${id}`, () => {
        const root = document.createElement('div')
        const s = screens(P(slug), [id], false).find((x) => x.id === id)!
        root.innerHTML = s.render().value
        s.mount?.(root)
        expect(root.querySelector('h1')).not.toBeNull()
        expect(root.textContent).not.toMatch(/undefined|NaN|\[object/)
        // Every dollar amount carries the estimate marker.
        const bare = root.innerHTML
          .replace(/\$[\d,]+<sup class="est"/g, '')
          .replace(/\$[\d,]+ to \$[\d,]+ \(est\.\)/g, '').match(/\$[\d,]{3,}/g)
        expect(bare ?? []).toEqual([])
      })
    }
  }
  it('registry covers every module id', () => {
    expect(Object.keys(REGISTRY).sort()).toEqual([...MODULE_IDS].sort())
  })
  it('competitor name is hidden when anonymized', () => {
    const root = document.createElement('div')
    root.innerHTML = REGISTRY.competitor_ads.render({ p: P(KB), loom: false }).value
    expect(root.textContent).not.toContain('Sample Competitor Remodeling')
    expect(root.textContent).toContain('A competitor in DFW')
  })
  it('missing competitor data still renders', () => {
    const p = parseProspect({ slug: 'bare' }).prospect!
    const root = document.createElement('div')
    root.innerHTML = REGISTRY.competitor_ads.render({ p, loom: false }).value
    expect(root.textContent).toContain('No ads captured yet')
  })
})

describe('interactions', () => {
  it('room preview changes the after image when a finish is picked', () => {
    const root = document.createElement('div')
    root.innerHTML = REGISTRY.room_remodel_preview.render({ p: P(KB), loom: false }).value
    mountRoomPreview(root)
    const after = root.querySelector('.rp-after')!
    const before = after.innerHTML
    ;(root.querySelectorAll('.swatches')[0]!.querySelectorAll('button')[2] as HTMLButtonElement).click()
    expect(root.querySelector('.rp-after')!.innerHTML).not.toBe(before)
    ;(root.querySelector('[data-room="bathroom"]') as HTMLButtonElement).click()
    expect(root.querySelector('.opt-label')?.textContent).toBe('Vanity')
  })
  it('instant quote range follows the inputs', () => {
    const root = document.createElement('div')
    root.innerHTML = REGISTRY.instant_quote.render({ p: P(KB), loom: false }).value
    REGISTRY.instant_quote.mount!(root, { p: P(KB), loom: false })
    expect(root.querySelector('#qc-range')?.textContent).toMatch(/\$.* to \$.*\(est\.\)/)
    expect(quoteRange('kitchen', 200, 1)).toEqual([30000, 60000])
    expect(quoteRange('kitchen', 200, 2)[0]).toBeGreaterThan(quoteRange('kitchen', 200, 0)[0])
  })
  it('gap calculator is conservative and safe on junk input', () => {
    expect(gapCalc({ missedCallsPerMonth: 18, stalledQuotesPerMonth: 14, avgJobValue: 32000 })).toMatchObject({ leadsPerYear: 384, low: 123000, high: 369000 })
    expect(gapCalc({ missedCallsPerMonth: NaN, stalledQuotesPerMonth: -5, avgJobValue: Infinity })).toMatchObject({ low: 0, high: 0 })
  })
})

describe('public site template', () => {
  it('reads the same JSON and shows preview, gap and competitor panels', () => {
    const el = document.createElement('div')
    el.innerHTML = renderSite(P(KB)).value
    expect(el.querySelector('#preview .rp')).not.toBeNull()
    expect(el.querySelector('#gap')).not.toBeNull()
    expect(el.querySelector('#ads .ad')).not.toBeNull()
    expect(el.textContent).toContain('Plano')
    expect(el.textContent).toContain('4.8 ★')
    expect(el.textContent).toContain('Estimate only')
    expect(el.textContent).not.toContain('Pinecrest')
  })
  it('hides the preview when the file turns it off', () => {
    const p = parseProspect({ slug: 'no-wedge', business: { name: 'X' }, site_wedge: { enabled: false } }).prospect!
    const el = document.createElement('div')
    el.innerHTML = renderSite(p).value
    expect(el.querySelector('.rp')).toBeNull()
    expect(el.querySelector('.gap-big')).toBeNull()
  })
})

describe('no sending of any kind', () => {
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]))
  it('source contains no network calls', () => {
    for (const f of walk('src').filter((x) => /\.(ts|css)$/.test(x))) {
      const t = readFileSync(f, 'utf8')
      expect(t, f).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|mailto:|tel:/)
    }
  })
  it('no provider or outbound switches exist', () => {
    const all = walk('src').map((f) => readFileSync(f, 'utf8')).join('\n')
    expect(all).not.toMatch(/process\.env|import\.meta\.env\.(?!BASE_URL)/)
  })
})
