import { parseProspect, type ParseResult } from './schema'

export const RAW_FILES = import.meta.glob('./prospects/*.json', { eager: true, import: 'default' }) as Record<string, unknown>

/** Bundled prospect files, keyed by slug. Only valid files are listed. */
export const BUNDLED: Record<string, ParseResult> = {}
for (const raw of Object.values(RAW_FILES)) {
  const r = parseProspect(raw)
  if (r.ok && r.prospect) BUNDLED[r.prospect.slug] = r
}

export function toB64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  bytes.forEach((b) => (bin += String.fromCharCode(b)))
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export function fromB64(s: string): string {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(pad)
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))
}

/** Find the prospect for a URL. A ?data= payload is used only when its own slug matches the URL slug. */
export function loadProspect(slug: string, dataParam: string | null): ParseResult | null {
  if (dataParam) {
    try {
      const r = parseProspect(JSON.parse(fromB64(dataParam)))
      if (r.ok && r.prospect && r.prospect.slug === slug) return r
    } catch {
      /* fall through to bundled */
    }
  }
  return BUNDLED[slug] ?? null
}
