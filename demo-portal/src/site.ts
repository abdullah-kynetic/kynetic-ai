import { brandVars, logo } from './brand'
import { gapCalc } from './gap'
import { html, money, Raw } from './html'
import { competitorAds } from './modules/tools'
import { mountRoomPreview, roomPreview } from './modules/tools'
import { facts } from './sample'
import { hasGapEstimate, type Prospect } from './schema'
import { gallery, speedCard } from './ui'

function joinList(a: string[]): string {
  return a.length < 3 ? a.join(' & ') : a.slice(0, -1).join(', ') + ' & ' + a[a.length - 1]
}

/** The prospect-branded public site. Reads the same JSON as the demo portal. */
export function renderSite(p: Prospect): Raw {
  const f = facts(p)
  const b = p.business
  const showPreview = p.site_wedge.enabled && p.site_wedge.room_remodel_preview
  return html`<div class="site" style="${brandVars(p)}">
    <header class="site-top"><div class="site-w">${logo(p)}<nav><a href="#preview">Preview your room</a><a href="#gap">Missed leads</a><a href="#ads">Ads</a><a class="site-cta" href="#quote">Get my quote</a></nav></div></header>
    <section class="site-hero"><div class="site-w">
      <p class="eyebrow">${f.metro}${b.city ? ' · ' + b.city : ''}</p>
      <h1>${joinList(f.specs.map((s) => s[0]!.toUpperCase() + s.slice(1)))} remodeling in ${f.city}</h1>
      <p class="lead">Clear prices, a real timeline, and someone who picks up the phone.${b.phone_display ? html` Call <b>${b.phone_display}</b>.` : ''}</p>
      ${b.rating !== null ? html`<p class="rating"><b>${b.rating.toFixed(1)} ★</b>${b.review_count !== null ? html` from ${b.review_count} Google reviews` : ''}</p>` : ''}
      <p class="areas">${f.area.join(' · ')}</p>
    </div></section>
    ${showPreview ? html`<section class="site-sec" id="preview"><div class="site-w"><h2>See your room before we start</h2><p class="muted">Pick finishes and slide between before and after.</p>${roomPreview(p, 'site')}</div></section>` : ''}
    ${b.project_photos.length ? html`<section class="site-sec alt" id="projects"><div class="site-w"><h2>Recent projects</h2>${gallery(b.project_photos, b.name)}</div></section>` : ''}
    ${p.meta.site_speed ? html`<section class="site-sec"><div class="site-w">${speedCard(p.meta.site_speed)}</div></section>` : ''}
    <section class="site-sec alt" id="gap"><div class="site-w"><h2>What missed leads may be costing you</h2>
      ${hasGapEstimate(p) ? html`<div class="gap-big"><div>${money(p.gap.estimate_low!)} to ${money(p.gap.estimate_high!)}<small> per year</small></div><p class="muted">${p.gap.estimate_basis}</p>${p.gap.sources.length ? html`<p class="muted">Sources: ${p.gap.sources.join('; ')}</p>` : ''}</div>` : ''}
      <div class="form gap-form" id="gapc">
        <label>Missed calls a month<input type="number" min="0" id="g-m" value="${p.gap.missed_calls_per_month ?? 10}"></label>
        <label>Quotes that go quiet a month<input type="number" min="0" id="g-q" value="${p.gap.quotes_sent_per_month ?? 8}"></label>
        <label>Average job value ($)<input type="number" min="0" id="g-a" value="${p.gap.avg_job_value ?? 25000}"></label>
        <div class="qc-out"><div class="muted">Your range (est.)</div><div class="qc-range" id="g-out"></div><div class="muted" id="g-basis"></div></div>
      </div></div></section>
    <section class="site-sec" id="ads"><div class="site-w">${competitorAds.render({ p, loom: false })}</div></section>
    <section class="site-sec alt" id="quote"><div class="site-w"><h2>Request your free visit</h2><p class="muted">Demo only. Nothing is sent.</p><form class="form" onsubmit="event.preventDefault();this.querySelector('.done').hidden=false"><label>Name<input></label><label>Mobile<input inputmode="tel"></label><button class="btn accent">Request visit</button><p class="done muted" hidden>Stub mode: nothing was sent.</p></form></div></section>
    <footer class="site-foot"><div class="site-w">${b.legal_name || b.name}${p.meta.is_sample ? ' · Sample business, not real' : ''}</div></footer>
  </div>`
}

export function mountSite(root: HTMLElement): void {
  mountRoomPreview(root)
  const g = (id: string) => root.querySelector<HTMLInputElement>(id)
  const m = g('#g-m'), q = g('#g-q'), a = g('#g-a')
  const out = root.querySelector<HTMLElement>('#g-out')
  const basis = root.querySelector<HTMLElement>('#g-basis')
  if (!m || !q || !a || !out || !basis) return
  const fmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
  const upd = () => {
    const r = gapCalc({ missedCallsPerMonth: Number(m.value), stalledQuotesPerMonth: Number(q.value), avgJobValue: Number(a.value) })
    out.textContent = `${fmt.format(r.low)} to ${fmt.format(r.high)} per year (est.)`
    basis.textContent = `Assumes 1% to 3% of ${Math.round(r.leadsPerYear)} lost chances a year become jobs. Estimate only, not a guarantee.`
  }
  ;[m, q, a].forEach((e) => e.addEventListener('input', upd))
  upd()
}
