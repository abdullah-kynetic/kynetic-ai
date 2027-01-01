// Tiny escaped-template helper. Every interpolated value is escaped unless wrapped in raw().
export class Raw {
  constructor(public value: string) {}
}
export const raw = (s: string) => new Raw(s)

export function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (ch) =>
    ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;',
  )
}

export function html(strings: TemplateStringsArray, ...vals: unknown[]): Raw {
  let out = ''
  strings.forEach((s, i) => {
    out += s
    if (i < vals.length) out += part(vals[i])
  })
  return new Raw(out)
}
function part(v: unknown): string {
  if (v instanceof Raw) return v.value
  if (Array.isArray(v)) return v.map(part).join('')
  if (v === false || v === null || v === undefined) return ''
  return esc(v)
}
export const str = (r: Raw | string) => (r instanceof Raw ? r.value : r)

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
/** Every dollar figure in the demo goes through here so it always carries the estimate marker. */
export function money(n: number): Raw {
  return html`<span class="money">${usd.format(n)}<sup class="est" title="Estimate or sample figure, not a guarantee">est.</sup></span>`
}
export const plainUsd = (n: number) => usd.format(n)

export function initials(name: string): string {
  const parts = name.replace(/[^A-Za-z0-9 &]/g, '').split(/\s+/).filter((w) => w && w !== '&')
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase()
}
