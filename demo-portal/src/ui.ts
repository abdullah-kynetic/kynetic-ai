import { html, Raw } from './html'

export type Tone = 'gray' | 'green' | 'orange' | 'blue' | 'red' | 'yellow' | 'purple'
export const tag = (text: string, tone: Tone = 'gray') => html`<span class="tag tag-${tone}"><i></i>${text}</span>`

export function tiles(items: { label: string; value: Raw | string; note?: string }[]): Raw {
  return html`<div class="tiles">${items.map((t) => html`<div class="stat"><div class="stat-label">${t.label}</div><div class="stat-value">${t.value}</div>${t.note ? html`<div class="stat-note">${t.note}</div>` : ''}</div>`)}</div>`
}

export function card(title: string, body: Raw | string, right?: Raw | string): Raw {
  return html`<section class="card"><header class="card-h"><span>${title}</span>${right ? html`<span class="card-r">${right}</span>` : ''}</header><div class="card-b">${body}</div></section>`
}

export function table(head: string[], rows: (Raw | string | number)[][], opts: { right?: number[]; id?: string } = {}): Raw {
  const r = opts.right ?? []
  return html`<div class="table-wrap"><table class="tbl" ${opts.id ? new Raw(`id="${opts.id}"`) : ''}><thead><tr>${head.map((h, i) => html`<th class="${r.includes(i) ? 'num' : ''}">${h}</th>`)}</tr></thead><tbody>${rows.map((row) => html`<tr>${row.map((c, i) => html`<td class="${r.includes(i) ? 'num' : ''}">${c}</td>`)}</tr>`)}</tbody></table></div>`
}

export function sampleNote(extra = ''): Raw {
  return html`<p class="sample-note">Sample data. Nothing here is real or sent. Dollar figures are illustrative estimates, not guarantees.${extra ? ' ' + extra : ''}</p>`
}

export function moduleHead(title: string, blurb: string, badge?: string): Raw {
  return html`<div class="mod-head"><h1>${title}${badge ? html` <span class="addon-badge">${badge}</span>` : ''}</h1><p>${blurb}</p></div>`
}

/** Chat bubbles. dir 'in' = lead, 'out' = business. */
export function bubbles(msgs: { dir: 'in' | 'out' | 'sys'; text: string; meta?: string }[], id?: string): Raw {
  return html`<div class="chat" ${id ? new Raw(`id="${id}"`) : ''}>${msgs.map((m, i) => html`<div class="bubble b-${m.dir}" style="--i:${i}">${m.text}${m.meta ? html`<small>${m.meta}</small>` : ''}</div>`)}</div>`
}

/** Simple inline-SVG bar chart. values are plain numbers. */
export function bars(labels: string[], values: number[], aria: string): Raw {
  const max = Math.max(...values, 1)
  const w = 520
  const h = 160
  const bw = w / labels.length
  const rects = values
    .map((v, i) => {
      const bh = Math.round((v / max) * (h - 28))
      return `<rect x="${i * bw + bw * 0.18}" y="${h - 20 - bh}" width="${bw * 0.64}" height="${bh}" rx="3" class="bar"/><text x="${i * bw + bw / 2}" y="${h - 5}" text-anchor="middle" class="bar-l">${labels[i]}</text>`
    })
    .join('')
  return new Raw(`<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${aria.replace(/"/g, '')}">${rects}</svg>`)
}
