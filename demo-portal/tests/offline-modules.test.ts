import { beforeEach, describe, expect, it } from 'vitest'
import { renderDemo, screens } from '../src/app'
import { REGISTRY } from '../src/modules'
import { CORE_MODULES, MODULE_IDS, parseProspect, type ModuleId } from '../src/schema'
import { BUNDLED } from '../src/data'
import { EXAMPLE_KITCHEN, installNetworkTrap } from './helpers/no-network'

installNetworkTrap()
beforeEach(() => {
  document.body.innerHTML = ''
  location.hash = ''
})

const example = () => parseProspect(EXAMPLE_KITCHEN).prospect!
const SLUGS = Object.keys(BUNDLED)

function mountModule(id: ModuleId, p = example()) {
  const s = screens(p, [id], false).find((x) => x.id === id)!
  const root = document.createElement('div')
  root.innerHTML = s.render().value
  document.body.appendChild(root)
  s.mount?.(root)
  return root
}

describe('the 10 core sample modules render invented data, offline', () => {
  it('there are exactly 10 core modules', () => expect(CORE_MODULES).toHaveLength(10))
  for (const id of CORE_MODULES) {
    it(`${id}: renders for Example Kitchen Co with sample label, est. markers and no live links`, () => {
      const root = mountModule(id)
      expect(root.querySelector('h1')!.textContent!.length).toBeGreaterThan(2)
      expect(root.textContent).not.toMatch(/undefined|NaN|\[object/)
      // sample-data label: the sample note, or a sample/stub tag on screens that carry their own
      expect(root.textContent!.toLowerCase()).toMatch(/sample|stub|illustrative|not confirmed|estimate/)
      // every dollar figure inside .money carries est.
      root.querySelectorAll('.money').forEach((m) => expect(m.textContent).toContain('est.'))
      // no real contact links and no external images
      expect(root.querySelector('a[href^="mailto:"], a[href^="tel:"], a[href^="sms:"]')).toBeNull()
      root.querySelectorAll('img').forEach((i) => expect(i.getAttribute('src') ?? '').not.toMatch(/^https?:\/\//))
      root.querySelectorAll('form').forEach((f) => expect(f.getAttribute('action')).toBeNull())
      expect(REGISTRY[id].label.length).toBeGreaterThan(0)
    })
    for (const slug of SLUGS) {
      it(`${id}: renders for bundled ${slug}`, () => {
        const root = mountModule(id, BUNDLED[slug]!.prospect!)
        expect(root.textContent).not.toMatch(/undefined|NaN|\[object/)
      })
    }
    it(`${id}: hostile business name is escaped`, () => {
      const p = parseProspect({ ...EXAMPLE_KITCHEN, slug: 'x', business: { ...EXAMPLE_KITCHEN.business, name: '<img src=x onerror=alert(1)>' } }).prospect!
      const root = mountModule(id, p)
      expect(root.querySelector('img[onerror]')).toBeNull()
      expect(root.querySelector('script')).toBeNull()
    })
  }
  it('full_seo add-on renders and is not part of "all"', () => {
    expect(MODULE_IDS).toContain('full_seo')
    expect(mountModule('full_seo').textContent).toMatch(/sample|estimate|illustrative/i)
    expect(CORE_MODULES).not.toContain('full_seo')
  })
})

describe('Example Kitchen Co full demo page', () => {
  it('shows a sample-data banner, its own name, and every core module screen', () => {
    const { root } = renderDemo(example(), 'all', false)
    document.body.appendChild(root)
    expect(root.querySelector('.banner')!.textContent).toContain('Sample prospect')
    expect(root.textContent).toContain('Example Kitchen Co')
    expect(root.textContent).toContain('Sample data only')
    expect(root.querySelectorAll('nav .nav-i')).toHaveLength(11) // overview + 10
    expect(root.textContent).toContain('PROVIDER_MODE=stub')
    expect(root.textContent).toContain('OUTBOUND_ENABLED=false')
  })
  it('a name containing HTML markup is displayed as escaped text on every screen', () => {
    const evil = '<script>window.__pwn=1</script><u id="pwn">Bold</u>'
    const p = parseProspect({ ...EXAMPLE_KITCHEN, slug: 'x', business: { ...EXAMPLE_KITCHEN.business, name: evil, owner_first_name: '<s id="pwn2">Sam</s>' } }).prospect!
    const { root } = renderDemo(p, 'all', false)
    document.body.appendChild(root)
    for (const id of ['overview', ...CORE_MODULES]) {
      location.hash = id
      window.dispatchEvent(new HashChangeEvent('hashchange'))
      expect(root.querySelector('script'), id).toBeNull()
      expect(root.querySelector('#pwn, #pwn2'), id).toBeNull()
    }
    expect(root.querySelector('.banner')).not.toBeNull()
    expect((window as unknown as { __pwn?: number }).__pwn).toBeUndefined()
    expect(root.innerHTML).toContain('&lt;script&gt;')
  })
})

describe('lead forms make no real submission', () => {
  it('instant quote form: submit is prevented, shows stub text, no network', () => {
    const root = mountModule('instant_quote')
    const form = root.querySelector<HTMLFormElement>('#qc-form')!
    expect(form.getAttribute('action')).toBeNull()
    expect(root.querySelector<HTMLElement>('#qc-done')!.hidden).toBe(true)
    const ev = new Event('submit', { cancelable: true, bubbles: true })
    form.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(root.querySelector<HTMLElement>('#qc-done')!.hidden).toBe(false)
    expect(root.querySelector('#qc-done')!.textContent).toContain('nothing was sent')
  })
  it('no module in any prospect renders a form with an action, method=post or file upload to a server', () => {
    for (const id of MODULE_IDS) {
      const root = mountModule(id)
      root.querySelectorAll('form').forEach((f) => {
        expect(f.getAttribute('action')).toBeNull()
        expect((f.getAttribute('method') ?? 'get').toLowerCase()).not.toBe('post')
      })
    }
  })
})
