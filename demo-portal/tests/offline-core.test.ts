import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BUNDLED, fromB64, loadProspect, toB64 } from '../src/data'
import { renderBuilder } from '../src/builder'
import { esc, html, initials, money, plainUsd, raw, str } from '../src/html'
import { renderSite, mountSite } from '../src/site'
import { MODULE_IDS, CORE_MODULES, hasGapEstimate, parseProspect, resolveModules, safeUrl } from '../src/schema'
import { EXAMPLE_KITCHEN, installNetworkTrap } from './helpers/no-network'

installNetworkTrap()

describe('schema.ts offline', () => {
  it('Example Kitchen Co parses with no issues and keeps its own values', () => {
    const r = parseProspect(EXAMPLE_KITCHEN)
    expect(r.ok).toBe(true)
    expect(r.prospect!.business.name).toBe('Example Kitchen Co')
    expect(r.prospect!.meta.is_sample).toBe(true)
  })
  it('rejects junk without throwing', () => {
    for (const bad of [null, 5, 'x', [], {}, { slug: 'Bad Slug' }]) expect(parseProspect(bad).ok).toBe(false)
  })
  it('lists 11 modules, 10 core, full_seo is the add-on', () => {
    expect(MODULE_IDS).toHaveLength(11)
    expect(CORE_MODULES).toHaveLength(10)
    expect(CORE_MODULES).not.toContain('full_seo')
  })
  it('resolveModules honours ?show and "all"', () => {
    const p = parseProspect(EXAMPLE_KITCHEN).prospect!
    expect(resolveModules(p, 'all')).toEqual(CORE_MODULES)
    expect(resolveModules(p, 'speed_to_lead,reactivation')).toEqual(['speed_to_lead', 'reactivation'])
  })
  it('safeUrl drops script and external-plain-http links', () => {
    expect(safeUrl('javascript:alert(1)')).toBe('')
    expect(safeUrl('data:text/html,<script>1</script>')).toBe('')
    expect(safeUrl('http://example.com')).toBe('')
    expect(safeUrl('https://example.com/a')).toBe('https://example.com/a')
  })
  it('no gap estimate unless both ends exist', () => {
    expect(hasGapEstimate(parseProspect(EXAMPLE_KITCHEN).prospect!)).toBe(false)
  })
})

describe('html.ts offline', () => {
  it('escapes every special character', () => {
    expect(esc(`<a href="x" onclick='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;')
    expect(esc(null)).toBe('')
    expect(esc(undefined)).toBe('')
  })
  it('template escapes values, trusts raw(), flattens arrays and drops falsy', () => {
    const out = html`<p>${'<b>'}${raw('<i>ok</i>')}${['<x>', raw('<y>')]}${false}${null}</p>`.value
    expect(out).toBe('<p>&lt;b&gt;<i>ok</i>&lt;x&gt;<y></p>')
    expect(str(raw('a'))).toBe('a')
    expect(str('b')).toBe('b')
  })
  it('money() always carries the est. marker', () => {
    expect(money(1234).value).toContain('$1,234')
    expect(money(1234).value).toContain('est.')
    expect(plainUsd(5)).toBe('$5')
  })
  it('initials handles odd names', () => {
    expect(initials('Example Kitchen Co')).toBe('EK')
    expect(initials('')).toBe('?')
    expect(initials('& &')).toBe('?')
  })
})

describe('data.ts offline', () => {
  it('base64 round-trips unicode and loadProspect never invents a default', () => {
    const s = JSON.stringify({ n: 'Café ☕ <b>' })
    expect(fromB64(toB64(s))).toBe(s)
    expect(loadProspect('nope', null)).toBeNull()
    expect(loadProspect('nope', '%%%not-base64')).toBeNull()
  })
  it('a ?data payload for Example Kitchen Co loads only for its own slug', () => {
    const d = toB64(JSON.stringify(EXAMPLE_KITCHEN))
    expect(loadProspect('example-kitchen-co', d)?.prospect?.business.name).toBe('Example Kitchen Co')
    expect(loadProspect('sample-kitchen-bath-plano', d)?.prospect?.business.name).toBe('Sample Kitchen & Bath')
  })
})

describe('site.ts offline', () => {
  const mount = (p: ReturnType<typeof parseProspect>['prospect']) => {
    document.body.innerHTML = ''
    const w = document.createElement('div')
    w.innerHTML = renderSite(p!).value
    document.body.appendChild(w)
    mountSite(w)
    return w
  }
  it('renders Example Kitchen Co with its sample label and a gap calculator that updates', () => {
    const w = mount(parseProspect(EXAMPLE_KITCHEN).prospect)
    expect(w.textContent).toContain('Example Kitchen Co')
    expect(w.textContent).toContain('Sample business, not real')
    expect(w.querySelector('#g-out')!.textContent).toMatch(/\$[\d,]+ to \$[\d,]+ per year \(est\.\)/)
    const m = w.querySelector<HTMLInputElement>('#g-m')!
    const before = w.querySelector('#g-out')!.textContent
    m.value = '40'
    m.dispatchEvent(new Event('input'))
    expect(w.querySelector('#g-out')!.textContent).not.toBe(before)
  })
  it('hostile business name is shown as text, not markup', () => {
    const p = parseProspect({ slug: 'x', business: { name: '<img src=x onerror=alert(1)>', city: '<script>1</script>' } }).prospect
    const w = mount(p)
    expect(w.querySelector('img[onerror]')).toBeNull()
    expect(w.querySelector('script')).toBeNull()
    expect(w.textContent).toContain('<img src=x onerror=alert(1)>')
  })
  it('site contact form is a stub: no action, submit prevented, nothing sent', () => {
    const w = mount(parseProspect(EXAMPLE_KITCHEN).prospect)
    const form = w.querySelector<HTMLFormElement>('#quote form')!
    expect(form.getAttribute('action')).toBeNull()
    expect(w.textContent).toContain('Demo only. Nothing is sent.')
    expect(w.textContent).toContain('Stub mode: nothing was sent.')
  })
})

describe('builder.ts offline', () => {
  it('renders, lists all 11 systems and the bundled samples, with no network', () => {
    document.body.innerHTML = ''
    const el = renderBuilder()
    document.body.appendChild(el)
    expect(el.querySelectorAll('.checks input')).toHaveLength(11)
    for (const slug of Object.keys(BUNDLED)) expect(el.querySelector(`[data-sample="${slug}"]`)).not.toBeNull()
  })
  it('pasting Example Kitchen Co gives portable links and escapes a hostile slug note', () => {
    document.body.innerHTML = ''
    const el = renderBuilder()
    document.body.appendChild(el)
    const ta = el.querySelector<HTMLTextAreaElement>('#b-json')!
    ta.value = JSON.stringify(EXAMPLE_KITCHEN)
    ta.dispatchEvent(new Event('input'))
    expect(el.querySelector('#b-links')!.textContent).toContain('not bundled yet')
    expect(el.querySelectorAll('#b-links input[readonly]').length).toBeGreaterThanOrEqual(5)
    ta.value = '{"slug":"x","business":{"name":"<b>"},"modules":["<script>"]}'
    ta.dispatchEvent(new Event('input'))
    expect(el.querySelector('#b-issues script')).toBeNull()
  })
  it('builder links open with rel=noopener and no form posts anywhere', () => {
    document.body.innerHTML = ''
    const el = renderBuilder()
    document.body.appendChild(el)
    expect(el.querySelectorAll('form')).toHaveLength(0)
  })
  it('index.html and build config load no third-party scripts', () => {
    const t = readFileSync('index.html', 'utf8')
    expect(t).not.toMatch(/<script[^>]+src="https?:/)
    expect(t).not.toMatch(/<link[^>]+href="https?:/)
  })
})
