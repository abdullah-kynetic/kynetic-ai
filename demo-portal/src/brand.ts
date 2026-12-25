import { esc, html, Raw } from './html'
import type { Prospect } from './schema'

function lum(hex: string): number {
  const h = hex.slice(1)
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number]
  const f = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
/** Black or white, whichever reads better on this color. */
export function readableOn(hex: string): string {
  return contrast(hex, '#14100c') >= contrast(hex, '#ffffff') ? '#14100c' : '#ffffff'
}
export function contrast(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number]
  return (x + 0.05) / (y + 0.05)
}

/** CSS variables from the prospect's colors. Values were validated as hex in the schema. */
export function brandVars(p: Prospect): string {
  const c = p.business.colors
  // A pale accent can fail as button text, so keep a darker text-safe shade for accent text on white.
  const accentText = contrast(c.accent, '#ffffff') >= 4.5 ? c.accent : c.primary
  return [
    `--brand-primary:${c.primary}`,
    `--brand-on-primary:${readableOn(c.primary)}`,
    `--brand-accent:${c.accent}`,
    `--brand-on-accent:${readableOn(c.accent)}`,
    `--brand-accent-text:${accentText}`,
    `--brand-bg:${c.background}`,
    `--brand-text:${c.text}`,
  ].join(';')
}

/** Logo image with a text fallback that shows when the image is missing or fails to load. */
export function logo(p: Prospect, size: 'sm' | 'lg' = 'sm'): Raw {
  const b = p.business
  const fb = html`<span class="logo-text">${b.logo_fallback_text}</span>`
  if (!b.logo_url) return html`<span class="logo logo-${size}">${fb}</span>`
  return html`<span class="logo logo-${size}"><img src="${b.logo_url}" alt="${b.name} logo" onerror="this.parentNode.classList.add('logo-failed');this.remove()"><span class="logo-fb">${fb}</span></span>`
}

export function tile(p: Prospect): Raw {
  const n = p.business.logo_fallback_text
  const ini = n
    .replace(/[^A-Za-z0-9 ]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
  return new Raw(`<span class="tile" aria-hidden="true">${esc(ini || '?')}</span>`)
}
