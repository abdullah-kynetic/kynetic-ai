import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { renderDemo } from '../src/app'
import { renderBuilder } from '../src/builder'
import { fromB64 } from '../src/data'
import { OUTBOUND_ENABLED, PROVIDER_MODE } from '../src/mode'
import { parseProspect } from '../src/schema'
import { renderSite } from '../src/site'

// Same field shapes as a real prospect file (boolean ad flag, primary_problem evidence, extra keys, https photos),
// with a made-up name so nothing real is committed here. Numbers are the real sample prospect's measured PageSpeed values.
const realShape = {
  slug: 'shape-check',
  business: { name: 'Shape Check Contractors', city: 'McKinney', metro: 'DFW', logo_url: 'https://example.com/logo.jpg', year_founded: 1996, project_photos: ['https://example.com/a.jpg', 'https://example.com/b.jpg'], colors: { primary: '#0e3256', accent: '#f5b21b' } },
  competitor: { prospect_meta_ads_active: false, ads: [] },
  gap: { estimate_basis: 'Dollar estimate: not confirmed. No sourced benchmark.', estimate_low: null, estimate_high: null },
  modules: ['room_remodel_preview'],
  site_wedge: { enabled: true, room_remodel_preview: true, sample_rooms: ['kitchen', 'bathroom'] },
  meta: { is_sample: false, primary_problem: { name: 'Slow mobile website', evidence: { pagespeed_mobile_performance: 25, lcp_seconds: 4.4, cls: 0.692, page_weight_kib: 7981, checked_at: '2026-12-25T05:12:14Z', report_url: 'https://pagespeed.web.dev/analysis/x' } } },
}

beforeEach(() => {
  document.body.innerHTML = ''
  location.hash = ''
})

describe('real-shaped prospect file', () => {
  const r = parseProspect(realShape)
  it('parses cleanly', () => {
    expect(r.ok).toBe(true)
    expect(r.issues).toEqual([])
    expect(r.prospect!.competitor.prospect_meta_ads_active).toBe(0)
    expect(r.prospect!.meta.site_speed).toMatchObject({ pagespeed_mobile: 25, lcp_seconds: 4.4, checked_at: '2026-12-25' })
  })
  it('overview shows the measured speed (labeled measured), photos, and the not-confirmed estimate line', () => {
    const el = renderDemo(r.prospect!, null, false).root
    document.body.appendChild(el)
    expect(el.textContent).toContain('25 / 100')
    expect(el.textContent).toContain('4.4 s')
    expect(el.textContent).toContain('Measured with Google PageSpeed Insights, not an estimate')
    expect(el.querySelectorAll('.gallery img')).toHaveLength(2)
    expect(el.textContent).toContain('Dollar estimate: not confirmed')
    expect(el.textContent).not.toMatch(/\$\d/)
  })
  it('site template shows photos and speed', () => {
    const el = document.createElement('div')
    el.innerHTML = renderSite(r.prospect!).value
    expect(el.querySelector('#projects .gallery')).not.toBeNull()
    expect(el.textContent).toContain('25 / 100')
  })
  it('a prospect with no speed data shows no speed card', () => {
    const el = renderDemo(parseProspect({ slug: 'x' }).prospect!, null, false).root
    expect(el.textContent).not.toContain('PageSpeed')
  })
})

describe('private prospect files (gitignored prospects-private/)', () => {
  const dir = join(__dirname, '..', 'prospects-private')
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : []
  it('every file present parses and renders all of its modules', () => {
    for (const f of files) {
      const r = parseProspect(JSON.parse(readFileSync(join(dir, f), 'utf8')))
      expect(r.ok, f).toBe(true)
      expect(r.issues, f).toEqual([])
      const el = renderDemo(r.prospect!, 'all', false).root
      expect(el.querySelector('#screen h1')).not.toBeNull()
    }
  })
  it('the folder is ignored by git so real prospects never reach the public repo', () => {
    expect(readFileSync(join(__dirname, '..', '.gitignore'), 'utf8')).toContain('prospects-private/')
  })
})

describe('safety switches', () => {
  it('stay on stub and off, and the page says so', () => {
    expect(PROVIDER_MODE).toBe('stub')
    expect(OUTBOUND_ENABLED).toBe(false)
    const el = renderDemo(parseProspect({ slug: 'x' }).prospect!, null, false).root
    expect(el.textContent).toContain('PROVIDER_MODE=stub · OUTBOUND_ENABLED=false')
  })
})

describe('voice demo', () => {
  const show = (vd: unknown) => {
    const el = renderDemo(parseProspect({ slug: 'x', business: { name: 'Voice Co' }, voice_demo: vd }).prospect!, 'speed_to_lead', false).root
    document.body.appendChild(el)
    location.hash = '#speed_to_lead'
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    return el.textContent ?? ''
  }
  it('shows a placeholder when there is no test line', () => {
    expect(show({ enabled: false })).toContain('Sample call recording')
  })
  it('shows the test line when enabled', () => {
    expect(show({ enabled: true, test_number_display: '(555) 010-0999' })).toContain('(555) 010-0999')
  })
})

describe('builder', () => {
  const mount = () => {
    const el = renderBuilder()
    document.body.appendChild(el)
    return el
  }
  const type = (el: HTMLElement, text: string) => {
    const ta = el.querySelector<HTMLTextAreaElement>('#b-json')!
    ta.value = text
    ta.dispatchEvent(new Event('input'))
  }
  const links = (el: HTMLElement) => [...el.querySelectorAll<HTMLInputElement>('.link-row input')].map((i) => i.value)
  const tick = (el: HTMLElement, id: string, on: boolean) => {
    const c = el.querySelector<HTMLInputElement>(`.checks input[value="${id}"]`)!
    c.checked = on
    c.dispatchEvent(new Event('change'))
  }

  it('lists every system with a checkbox, and the bundled samples', () => {
    const el = mount()
    expect(el.querySelectorAll('.checks input')).toHaveLength(11)
    expect(el.querySelectorAll('[data-sample]')).toHaveLength(2)
  })
  it('loading a sample validates it, ticks its modules and produces links', () => {
    const el = mount()
    ;(el.querySelector('[data-sample="sample-kitchen-bath-plano"]') as HTMLElement).click()
    expect(el.querySelector('.issues .ok')).not.toBeNull()
    const ticked = [...el.querySelectorAll<HTMLInputElement>('.checks input:checked')].map((c) => c.value)
    expect(ticked).toEqual(['speed_to_lead', 'quote_follow_up', 'reactivation'])
    const l = links(el)
    expect(l[0]).toMatch(/\/d\/sample-kitchen-bath-plano$/)
    expect(l[1]).toMatch(/\?loom=1$/)
  })
  it('ticking different systems adds ?show= and the portable link carries the new list', () => {
    const el = mount()
    ;(el.querySelector('[data-sample="sample-kitchen-bath-plano"]') as HTMLElement).click()
    tick(el, 'reactivation', false)
    tick(el, 'competitor_ads', true)
    const l = links(el)
    expect(l[0]).toContain('?show=speed_to_lead,quote_follow_up,competitor_ads')
    const data = new URL(l[2]!).searchParams.get('data')!
    expect(JSON.parse(fromB64(data)).modules).toEqual(['speed_to_lead', 'quote_follow_up', 'competitor_ads'])
  })
  it('a pasted prospect that is not bundled gets portable links and a note', () => {
    const el = mount()
    type(el, JSON.stringify({ slug: 'pasted-one', business: { name: 'Pasted One' }, modules: ['review_requests'] }))
    expect(el.querySelector('#b-links')!.textContent).toContain('not bundled yet')
    expect(links(el).every((x) => x.includes('pasted-one'))).toBe(true)
    expect(links(el).some((x) => x.includes('?data='))).toBe(true)
  })
  it('reports invalid JSON, unusable files and per-field fallbacks', () => {
    const el = mount()
    type(el, '{not json')
    expect(el.querySelector('.issues')!.textContent).toContain('not valid JSON')
    type(el, '{"slug":"Bad Slug"}')
    expect(el.querySelector('.issues')!.textContent).toContain('Cannot use this file')
    type(el, JSON.stringify({ slug: 'ok-one', business: { colors: { accent: 'red' } } }))
    expect(el.querySelector('.issues')!.textContent).toContain('business.colors.accent')
  })
  it('clear and tick-all-core buttons work', () => {
    const el = mount()
    type(el, JSON.stringify({ slug: 'ok-two' }))
    ;(el.querySelector('#b-core') as HTMLElement).click()
    expect(el.querySelectorAll('.checks input:checked')).toHaveLength(10)
    ;(el.querySelector('#b-none') as HTMLElement).click()
    expect(el.querySelectorAll('.checks input:checked')).toHaveLength(0)
  })
})

describe('builder file upload', () => {
  it('rejects a file over 1 MB with a message', async () => {
    document.body.innerHTML = ''
    const el = renderBuilder()
    document.body.appendChild(el)
    const input = el.querySelector<HTMLInputElement>('#b-file')!
    const big = new File(['x'.repeat(1_000_001)], 'big.json', { type: 'application/json' })
    Object.defineProperty(input, 'files', { value: [big] })
    input.dispatchEvent(new Event('change'))
    await Promise.resolve()
    expect(el.querySelector('.issues')!.textContent).toContain('over 1 MB')
  })
  it('loads a small file into the editor', async () => {
    document.body.innerHTML = ''
    const el = renderBuilder()
    document.body.appendChild(el)
    const input = el.querySelector<HTMLInputElement>('#b-file')!
    const f = new File([JSON.stringify({ slug: 'from-file', business: { name: 'From File' } })], 'p.json', { type: 'application/json' })
    Object.defineProperty(input, 'files', { value: [f] })
    input.dispatchEvent(new Event('change'))
    await new Promise((r) => setTimeout(r, 50))
    expect(el.querySelector<HTMLInputElement>('.link-row input')!.value).toContain('/d/from-file')
  })
})
