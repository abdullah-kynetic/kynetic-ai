import { html, Raw, money } from '../html'
import { afterSvg, beforeSvg, defaultChoice, ROOMS, roomsFor, tintColor, type Choice, type RoomDef } from '../roomart'
import { facts } from '../sample'
import type { Prospect } from '../schema'
import { card, moduleHead, sampleNote, tag, tiles } from '../ui'
import type { DemoModule } from './types'

/** The room-remodel preview block. Shared by the demo module and the public site template. */
export function roomPreview(p: Prospect, uid: string): Raw {
  const rooms = roomsFor(p.site_wedge.sample_rooms)
  const room = rooms[0]!
  const choice = defaultChoice(room)
  return html`<div class="rp" data-rp="${uid}" data-rooms="${rooms.map((r) => r.id).join(',')}">
    <div class="rp-controls">
      ${rooms.length > 1 ? html`<div class="seg" role="tablist" aria-label="Room">${rooms.map((r, i) => html`<button class="seg-b ${i === 0 ? 'on' : ''}" data-room="${r.id}" role="tab">${r.label}</button>`)}</div>` : ''}
      <div class="rp-opts"></div>
      <label class="btn upload">Upload a room photo<input type="file" accept="image/*" hidden class="rp-file"></label>
      <p class="muted rp-note">Photos stay in your browser and are never uploaded. Without an image model, an uploaded photo gets a color tint only. The illustrated rooms are a curated sample set.</p>
    </div>
    <div class="rp-stage">
      <div class="rp-pane rp-before">${new Raw(beforeSvg(room))}</div>
      <div class="rp-pane rp-after" style="clip-path:inset(0 0 0 50%)">${new Raw(afterSvg(room, choice))}</div>
      <div class="rp-handle" style="left:50%"></div>
      <span class="rp-lab l">Before</span><span class="rp-lab r">After (concept)</span>
      <input class="rp-range" type="range" min="0" max="100" value="50" aria-label="Compare before and after">
    </div></div>`
}

export function mountRoomPreview(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('.rp').forEach((rp) => {
    const before = rp.querySelector<HTMLElement>('.rp-before')!
    const after = rp.querySelector<HTMLElement>('.rp-after')!
    const handle = rp.querySelector<HTMLElement>('.rp-handle')!
    const range = rp.querySelector<HTMLInputElement>('.rp-range')!
    const opts = rp.querySelector<HTMLElement>('.rp-opts')!
    const file = rp.querySelector<HTMLInputElement>('.rp-file')!
    const ids = (rp.dataset.rooms ?? '').split(',')
    let room: RoomDef = ROOMS.find((r) => r.id === ids[0]) ?? ROOMS[0]!
    let choice: Choice = defaultChoice(room)
    let photo = ''

    const draw = () => {
      if (photo) {
        before.innerHTML = ''
        after.innerHTML = ''
        const img = document.createElement('img')
        img.src = photo
        img.alt = 'Your uploaded room photo'
        before.appendChild(img)
        after.appendChild(img.cloneNode() as HTMLImageElement)
        const tint = document.createElement('div')
        tint.className = 'rp-tint'
        tint.style.background = tintColor(room, choice)
        after.appendChild(tint)
      } else {
        before.innerHTML = beforeSvg(room)
        after.innerHTML = afterSvg(room, choice)
      }
    }
    const buildOpts = () => {
      opts.innerHTML = ''
      room.groups.forEach((g) => {
        const wrap = document.createElement('div')
        wrap.className = 'opt-group'
        const lab = document.createElement('div')
        lab.className = 'opt-label'
        lab.textContent = g.label
        wrap.appendChild(lab)
        const row = document.createElement('div')
        row.className = 'swatches'
        g.options.forEach((o) => {
          const b = document.createElement('button')
          b.type = 'button'
          b.className = 'sw' + (choice[g.key] === o.id ? ' on' : '')
          b.title = o.label
          b.setAttribute('aria-label', `${g.label}: ${o.label}`)
          b.setAttribute('aria-pressed', String(choice[g.key] === o.id))
          b.style.background = o.color
          b.addEventListener('click', () => {
            choice = { ...choice, [g.key]: o.id }
            buildOpts()
            draw()
          })
          row.appendChild(b)
        })
        wrap.appendChild(row)
        opts.appendChild(wrap)
      })
    }
    rp.querySelectorAll<HTMLButtonElement>('.seg-b').forEach((b) =>
      b.addEventListener('click', () => {
        room = ROOMS.find((r) => r.id === b.dataset.room) ?? room
        choice = defaultChoice(room)
        if (photo) URL.revokeObjectURL(photo)
        photo = ''
        rp.querySelectorAll('.seg-b').forEach((x) => x.classList.toggle('on', x === b))
        buildOpts()
        draw()
      }),
    )
    range.addEventListener('input', () => {
      after.style.clipPath = `inset(0 0 0 ${range.value}%)`
      handle.style.left = range.value + '%'
    })
    file.addEventListener('change', () => {
      const f = file.files?.[0]
      if (!f || !f.type.startsWith('image/')) return
      if (photo) URL.revokeObjectURL(photo)
      photo = URL.createObjectURL(f)
      draw()
    })
    buildOpts()
  })
}

export const roomRemodelPreview: DemoModule = {
  id: 'room_remodel_preview',
  label: 'Room remodel preview',
  blurb: 'Visitors pick finishes and see their room before and after.',
  render({ p }) {
    const f = facts(p)
    return html`${moduleHead('Room-remodel preview', `This sits on ${f.biz}'s website. A homeowner uploads a photo or picks a sample room, chooses finishes, and sees a before and after. It turns "just looking" into a booked visit.`)}
      ${card('Try it', roomPreview(p, 'module'), tag('Curated sample set', 'blue'))}
      ${sampleNote('Rooms are illustrations, not renders of a real home.')}`
  },
  mount: (root) => mountRoomPreview(root),
}

/** Base price per square foot (low, high) by project. Sample figures. */
const QUOTE_BASE: Record<string, [number, number]> = {
  kitchen: [150, 300],
  bathroom: [200, 400],
  'whole home': [120, 250],
  basement: [60, 110],
  addition: [200, 350],
}

export function quoteRange(project: string, sqft: number, finish: number): [number, number] {
  const [lo, hi] = QUOTE_BASE[project] ?? [100, 220]
  const m = [0.85, 1, 1.35][finish] ?? 1
  const round = (n: number) => Math.round(n / 500) * 500
  return [round(lo * sqft * m), round(hi * sqft * m)]
}

export const instantQuote: DemoModule = {
  id: 'instant_quote',
  label: 'Instant quote calculator',
  blurb: 'A homeowner gets a price range in 60 seconds. You get a warm lead.',
  render({ p }) {
    const f = facts(p)
    const all = Object.keys(QUOTE_BASE)
    const mine = all.filter((k) => f.specs.some((s) => s.toLowerCase() === k))
    const list = [...mine, ...all.filter((k) => !mine.includes(k))]
    return html`${moduleHead('Instant quote calculator', `${f.biz} visitors answer three questions and see a price range. The range is a starting point, and the visit confirms the real number.`)}
      <div class="cols">
        ${card('Calculator', html`<div class="form" id="qc">
          <label>Project<select id="qc-proj">${list.map((k) => html`<option value="${k}">${k[0]!.toUpperCase() + k.slice(1)}</option>`)}</select></label>
          <label><span>Size: <b id="qc-sq-v">200</b> sq ft</span><input id="qc-sq" type="range" min="40" max="2000" step="10" value="200"></label>
          <label>Finish level<select id="qc-fin"><option value="0">Standard</option><option value="1" selected>Mid-range</option><option value="2">High-end</option></select></label>
          <div class="qc-out"><div class="muted">Your range</div><div class="qc-range" id="qc-range"></div><div class="muted">Estimate only. Not a quote or a guarantee.</div></div>
        </div>`)}
        ${card('Get your exact number', html`<form class="form" id="qc-form"><label>Name<input placeholder="Your name"></label><label>Mobile<input placeholder="(555) 010-0000" inputmode="tel"></label><label class="check"><input type="checkbox"> I agree to be contacted about my project (sample consent line)</label><button class="btn accent" type="submit">Request my visit</button><p class="muted" id="qc-done" hidden>Stub mode: nothing was sent. In production this creates a lead and alerts ${f.owner === 'there' ? 'the owner' : f.owner}.</p></form>`)}
      </div>
      ${tiles([{ label: 'Visitors who finish', value: '38%', note: 'sample' }, { label: 'Leads per month', value: '21', note: 'sample' }, { label: 'Avg job value', value: money(f.avg), note: 'from your inputs' }])}
      ${sampleNote()}`
  },
  mount(root) {
    const q = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)
    const proj = q<HTMLSelectElement>('#qc-proj'), sq = q<HTMLInputElement>('#qc-sq'), fin = q<HTMLSelectElement>('#qc-fin')
    const out = q('#qc-range'), sv = q('#qc-sq-v')
    if (!proj || !sq || !fin || !out || !sv) return
    const fmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
    const upd = () => {
      sv.textContent = sq.value
      const [lo, hi] = quoteRange(proj.value, Number(sq.value), Number(fin.value))
      out.textContent = `${fmt.format(lo)} to ${fmt.format(hi)} (est.)`
    }
    ;[proj, sq, fin].forEach((e) => e.addEventListener('input', upd))
    upd()
    q<HTMLFormElement>('#qc-form')?.addEventListener('submit', (e) => {
      e.preventDefault()
      const d = q('#qc-done')
      if (d) d.hidden = false
    })
  },
}

export const competitorAds: DemoModule = {
  id: 'competitor_ads',
  label: 'Competitor ad teardown',
  blurb: 'What nearby competitors run on Meta, and the ads built for you.',
  render({ p }) {
    const f = facts(p)
    const c = p.competitor
    const rival = c.anonymize_in_public || !c.name ? `A competitor in ${f.metro}` : c.name
    const adCard = (a: { headline: string; primary_text: string; image_url: string; library_url: string }, i: number, mine: boolean) =>
      html`<article class="ad ${mine ? 'mine' : ''}"><div class="ad-img">${a.image_url ? html`<img src="${a.image_url}" alt="">` : html`<span>${mine ? 'Your ad' : 'Ad'} ${i + 1}</span>`}</div><div class="ad-body"><b>${a.headline || 'Untitled ad'}</b><p>${a.primary_text}</p>${a.library_url ? html`<a href="${a.library_url}" target="_blank" rel="noopener noreferrer">View in Meta Ad Library</a>` : ''}</div></article>`
    const mineAds = c.prospect_meta_ads_active
    return html`${moduleHead('Competitor ad teardown', `${rival} advertises on Meta. ${f.biz} ${mineAds === null ? 'may not be advertising yet' : mineAds === 0 ? 'has no active ads' : `has ${mineAds} active ad${mineAds === 1 ? '' : 's'}`}. Here is what they run and what we would run for you.`)}
      ${tiles([
        { label: 'Competitor active ads', value: c.meta_ads_active === null ? 'n/a' : String(c.meta_ads_active), note: 'Meta Ad Library' },
        { label: 'Longest-running ad', value: c.months_running === null ? 'n/a' : `${c.months_running} mo`, note: c.longest_running_ad_start ? `since ${c.longest_running_ad_start}` : '' },
        { label: `${f.biz} active ads`, value: mineAds === null ? 'n/a' : String(mineAds) },
      ])}
      ${card(`${rival}: ads we found`, c.ads.length === 0 ? html`<p class="muted">No ads captured yet for this prospect.</p>` : html`<div class="ads">${c.ads.map((a, i) => adCard(a, i, false))}</div>`)}
      ${card(`Ads built for ${f.biz}`, c.custom_ads_for_prospect.length ? html`<div class="ads">${c.custom_ads_for_prospect.map((a, i) => adCard(a, i, true))}</div><p class="muted">Drafts only. Nothing is published or paid for from this demo.</p>` : html`<p class="muted">Custom ads are added per prospect.</p>`, tag('Drafts', 'orange'))}
      ${sampleNote(p.meta.is_sample ? 'This prospect is a made-up business.' : 'Ad data comes from the public Meta Ad Library.')}`
  },
}
