import { brandVars, logo } from './brand'
import { html, money, Raw } from './html'
import { REGISTRY, type ModuleCtx } from './modules'
import { OUTBOUND_ENABLED, PROVIDER_MODE } from './mode'
import { facts } from './sample'
import { DEFAULT_ESTIMATE_BASIS, hasGapEstimate, resolveModules, type ModuleId, type Prospect } from './schema'
import { card, gallery, sampleNote, speedCard, tag, tiles } from './ui'

export const OVERVIEW = 'overview'

function overview(p: Prospect, mods: ModuleId[]): Raw {
  const f = facts(p)
  const b = p.business
  return html`<div class="mod-head"><h1>${f.owner === 'there' ? 'Welcome' : 'Welcome, ' + f.owner}</h1>
    <p>This is ${f.biz} with the systems we would run for you. ${mods.length === 1 ? 'One system is shown below.' : `${mods.length} systems are shown below.`} Click any to see it working.</p></div>
    ${tiles([
      { label: 'Business', value: b.name },
      { label: 'Location', value: [b.city, b.metro].filter(Boolean).join(', ') || 'n/a' },
      { label: 'Google rating', value: b.rating !== null ? `${b.rating.toFixed(1)} ★` : 'n/a', note: b.review_count !== null ? `${b.review_count} reviews` : '' },
    ])}
    ${hasGapEstimate(p) ? card('What the gap may be costing you', html`<div class="gap-big"><div>${money(p.gap.estimate_low!)} to ${money(p.gap.estimate_high!)}<small> per year</small></div><p class="muted">${p.gap.estimate_basis}</p>${p.gap.sources.length ? html`<p class="muted">Sources: ${p.gap.sources.join('; ')}</p>` : ''}</div>`, tag('Estimate', 'orange')) : ''}
    ${!hasGapEstimate(p) && p.gap.estimate_basis !== DEFAULT_ESTIMATE_BASIS ? html`<p class="muted">${p.gap.estimate_basis}</p>` : ''}
    ${p.meta.site_speed ? speedCard(p.meta.site_speed) : ''}
    ${p.business.project_photos.length ? card('Recent projects', gallery(p.business.project_photos, p.business.name)) : ''}
    <div class="mod-grid">${mods.map((id) => { const m = REGISTRY[id]; return html`<a class="mod-card" href="#${id}"><b>${m.label}${m.addon ? html` <span class="addon-badge">Add-on</span>` : ''}</b><span>${m.blurb}</span></a>` })}</div>
    ${p.loom.url ? html`<p class="muted">Walkthrough video: <a href="${p.loom.url}" target="_blank" rel="noopener noreferrer">watch the recording</a></p>` : ''}
    ${p.voice_demo.enabled && p.voice_demo.test_number_display ? html`<p class="muted">Voice demo line: ${p.voice_demo.test_number_display} (test line, prospect demos only)</p>` : ''}
    ${sampleNote()}`
}

export interface Screen {
  id: string
  label: string
  render: () => Raw
  mount?: (root: HTMLElement) => void
}

export function screens(p: Prospect, mods: ModuleId[], loom: boolean): Screen[] {
  const ctx: ModuleCtx = { p, loom }
  return [
    { id: OVERVIEW, label: 'Overview', render: () => overview(p, mods) },
    ...mods.map((id) => {
      const m = REGISTRY[id]
      return { id, label: m.label, render: () => m.render(ctx), mount: m.mount ? (r: HTMLElement) => m.mount!(r, ctx) : undefined }
    }),
  ]
}

export function renderDemo(p: Prospect, show: string | null, loom: boolean): { root: HTMLElement; destroy: () => void } {
  const mods = resolveModules(p, show)
  const list = screens(p, mods, loom)
  const el = document.createElement('div')
  el.className = 'app' + (loom ? ' loom' : '')
  el.setAttribute('style', brandVars(p))
  const bcHtml = (s: Screen) => html`<span class="crumb">${p.business.name}</span><span class="sep">/</span><span>${s.label}</span>`
  el.innerHTML = html`
    ${p.meta.is_sample ? html`<div class="banner">Sample prospect: a made-up business used to show how the demo looks.</div>` : ''}
    <div class="shell">
      <aside class="side"><div class="brand">${logo(p)}</div>
        <nav aria-label="Systems">${list.map((s) => html`<a href="#${s.id}" data-s="${s.id}" class="nav-i">${s.label}</a>`)}</nav>
        <div class="side-foot">Demo by Kynetic AI<br>${p.meta.is_sample ? 'Sample data only' : 'Illustrative screens'}</div></aside>
      <main class="main"><div class="topbar"><div class="bc"></div><span class="grow"></span>${tag(`PROVIDER_MODE=${PROVIDER_MODE} · OUTBOUND_ENABLED=${OUTBOUND_ENABLED}`, 'gray')}</div>
        <div class="content" id="screen"></div>
        <div class="loom-bar"><button class="btn" id="prev">Back</button><div class="dots"></div><button class="btn accent" id="next">Next</button></div></main>
    </div>`.value
  const screenEl = el.querySelector<HTMLElement>('#screen')!
  const bc = el.querySelector<HTMLElement>('.bc')!
  const dots = el.querySelector<HTMLElement>('.dots')!
  dots.innerHTML = list.map((s) => `<i data-d="${s.id}"></i>`).join('')

  const idx = () => Math.max(0, list.findIndex((s) => s.id === location.hash.slice(1)))
  const show1 = () => {
    const i = idx()
    const s = list[i]!
    screenEl.innerHTML = s.render().value
    s.mount?.(screenEl)
    bc.innerHTML = bcHtml(s).value
    el.querySelectorAll<HTMLElement>('.nav-i').forEach((a) => a.classList.toggle('on', a.dataset.s === s.id))
    dots.querySelectorAll<HTMLElement>('i').forEach((d) => d.classList.toggle('on', d.dataset.d === s.id))
    el.querySelector<HTMLButtonElement>('#prev')!.disabled = i === 0
    el.querySelector<HTMLButtonElement>('#next')!.disabled = i === list.length - 1
    screenEl.scrollTop = 0
    window.scrollTo(0, 0)
  }
  const go = (d: number) => {
    const n = list[Math.min(list.length - 1, Math.max(0, idx() + d))]!
    location.hash = n.id
  }
  el.querySelector('#prev')!.addEventListener('click', () => go(-1))
  el.querySelector('#next')!.addEventListener('click', () => go(1))
  const key = (e: KeyboardEvent) => {
    if (!loom) return
    const t = e.target as HTMLElement
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName)) return
    if (e.key === 'ArrowRight') go(1)
    if (e.key === 'ArrowLeft') go(-1)
  }
  window.addEventListener('hashchange', show1)
  window.addEventListener('keydown', key)
  show1()
  return { root: el, destroy: () => { window.removeEventListener('hashchange', show1); window.removeEventListener('keydown', key) } }
}
