// Custom-values schema for the demo portal (Strategy/gtm-v2-and-free-stack.md section 2).
// One JSON per prospect. parseProspect() never throws and never returns another prospect's data:
// every missing or invalid value falls back to a neutral constant defined in this file.

export const MODULE_IDS = [
  'speed_to_lead',
  'quote_follow_up',
  'reactivation',
  'review_requests',
  'referral_requests',
  'instant_quote',
  'room_remodel_preview',
  'competitor_ads',
  'managed_ai_team',
  'morning_dashboard',
  'full_seo',
] as const
export type ModuleId = (typeof MODULE_IDS)[number]

/** Core modules. Full SEO is an add-on and is only shown when listed on purpose. */
export const CORE_MODULES: ModuleId[] = MODULE_IDS.filter((m) => m !== 'full_seo')
export const DEFAULT_MODULES: ModuleId[] = ['speed_to_lead']

export interface Ad {
  headline: string
  primary_text: string
  image_url: string
  library_url: string
}

export interface Prospect {
  slug: string
  business: {
    name: string
    legal_name: string
    owner_first_name: string
    owner_full_name: string
    logo_url: string
    logo_fallback_text: string
    colors: { primary: string; accent: string; background: string; text: string }
    phone_display: string
    website: string
    city: string
    metro: string
    service_area: string[]
    specialties: string[]
    rating: number | null
    review_count: number | null
    project_photos: string[]
  }
  competitor: {
    name: string
    anonymize_in_public: boolean
    meta_ads_active: number | null
    longest_running_ad_start: string
    months_running: number | null
    prospect_meta_ads_active: number | null
    ads: Ad[]
    custom_ads_for_prospect: Ad[]
  }
  gap: {
    missed_calls_per_month: number | null
    quotes_sent_per_month: number | null
    avg_job_value: number | null
    estimate_low: number | null
    estimate_high: number | null
    estimate_basis: string
    sources: string[]
  }
  modules: ModuleId[]
  site_wedge: { enabled: boolean; room_remodel_preview: boolean; sample_rooms: string[] }
  voice_demo: { enabled: boolean; test_number_display: string }
  loom: { url: string; recorded_on: string }
  meta: { prepared_by: string; data_checked_on: string; is_sample: boolean; site_speed: SiteSpeed | null }
}

/** Measured website speed (PageSpeed Insights). A measurement with a date and a report link, not an estimate. */
export interface SiteSpeed {
  problem: string
  pagespeed_mobile: number | null
  lcp_seconds: number | null
  cls: number | null
  page_weight_kib: number | null
  checked_at: string
  report_url: string
}

export const NEUTRAL_COLORS = {
  primary: '#281f1c',
  accent: '#d9662a',
  background: '#ffffff',
  text: '#1a1a1a',
}
export const DEFAULT_ESTIMATE_BASIS =
  'Estimate only. Based on public signals and industry benchmarks. Not a guarantee.'

export interface Issue {
  path: string
  message: string
}
export interface ParseResult {
  ok: boolean
  prospect: Prospect | null
  issues: Issue[]
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)

class Ctx {
  issues: Issue[] = []
  warn(path: string, message: string) {
    this.issues.push({ path, message })
  }
}

function str(c: Ctx, path: string, v: unknown, fallback = '', max = 300): string {
  if (v === undefined || v === null) return fallback
  if (typeof v !== 'string') {
    c.warn(path, 'expected text, using fallback')
    return fallback
  }
  const t = v.trim()
  if (t.length > max) {
    c.warn(path, `longer than ${max} characters, trimmed`)
    return t.slice(0, max)
  }
  return t
}

function num(c: Ctx, path: string, v: unknown, min: number, max: number): number | null {
  if (v === undefined || v === null || v === '') return null
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    c.warn(path, 'expected a number, left empty')
    return null
  }
  if (v < min || v > max) {
    c.warn(path, `outside ${min} to ${max}, left empty`)
    return null
  }
  return v
}

function bool(c: Ctx, path: string, v: unknown, fallback: boolean): boolean {
  if (v === undefined || v === null) return fallback
  if (typeof v !== 'boolean') {
    c.warn(path, 'expected true or false, using fallback')
    return fallback
  }
  return v
}

function strList(c: Ctx, path: string, v: unknown, maxItems = 30): string[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) {
    c.warn(path, 'expected a list, using empty list')
    return []
  }
  return v
    .slice(0, maxItems)
    .filter((x): x is string => typeof x === 'string' && x.trim() !== '')
    .map((x) => x.trim().slice(0, 200))
}

/** Only same-site paths, https, or inline image data. Everything else is dropped. */
export function safeUrl(u: string): string {
  const t = u.trim()
  if (t === '') return ''
  if (/^\/(?!\/)/.test(t)) return t
  if (/^https:\/\/[^\s"'<>]+$/i.test(t)) return t
  if (/^data:image\/(png|jpeg|webp|svg\+xml);base64,[a-z0-9+/=]+$/i.test(t)) return t
  return ''
}

function url(c: Ctx, path: string, v: unknown): string {
  const raw = str(c, path, v, '', 2000)
  if (raw === '') return ''
  const ok = safeUrl(raw)
  if (ok === '') c.warn(path, 'link not allowed (use a /path or https link), dropped')
  return ok
}

function color(c: Ctx, path: string, v: unknown, fallback: string): string {
  if (v === undefined || v === null || v === '') return fallback
  if (typeof v !== 'string' || !HEX_RE.test(v.trim())) {
    c.warn(path, 'not a hex color like #d9662a, using brand default')
    return fallback
  }
  const h = v.trim().toLowerCase()
  return h.length === 4 ? '#' + h.slice(1).split('').map((x) => x + x).join('') : h
}

function dateStr(c: Ctx, path: string, v: unknown): string {
  const s = str(c, path, v, '', 10)
  if (s === '') return ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) {
    c.warn(path, 'expected a date like 2025-12-01, left empty')
    return ''
  }
  return s
}

function ads(c: Ctx, path: string, v: unknown): Ad[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) {
    c.warn(path, 'expected a list of ads, using empty list')
    return []
  }
  const out: Ad[] = []
  v.slice(0, 12).forEach((a, i) => {
    if (!isRec(a)) {
      c.warn(`${path}[${i}]`, 'expected an ad object, skipped')
      return
    }
    const ad: Ad = {
      headline: str(c, `${path}[${i}].headline`, a.headline, '', 120),
      primary_text: str(c, `${path}[${i}].primary_text`, a.primary_text, '', 600),
      image_url: url(c, `${path}[${i}].image_url`, a.image_url),
      library_url: url(c, `${path}[${i}].library_url`, a.library_url),
    }
    if (ad.headline || ad.primary_text) out.push(ad)
  })
  return out
}

export function parseModuleList(c: Ctx | null, path: string, v: unknown): ModuleId[] {
  const list: unknown[] = v === 'all' ? CORE_MODULES : Array.isArray(v) ? v : []
  const out: ModuleId[] = []
  for (const m of list) {
    if (typeof m === 'string' && (MODULE_IDS as readonly string[]).includes(m)) {
      if (!out.includes(m as ModuleId)) out.push(m as ModuleId)
    } else c?.warn(path, `unknown module "${String(m)}", dropped`)
  }
  return out
}

/** Validate a raw value. Returns ok:false (and no prospect) only when the file cannot be used at all. */
export function parseProspect(raw: unknown): ParseResult {
  const c = new Ctx()
  if (!isRec(raw)) {
    return { ok: false, prospect: null, issues: [{ path: '', message: 'file is not a JSON object' }] }
  }
  const slug = typeof raw.slug === 'string' ? raw.slug.trim() : ''
  if (!SLUG_RE.test(slug) || slug.length > 80) {
    return {
      ok: false,
      prospect: null,
      issues: [{ path: 'slug', message: 'slug is required: lowercase letters, numbers and dashes' }],
    }
  }
  const b = isRec(raw.business) ? raw.business : {}
  if (raw.business !== undefined && !isRec(raw.business)) c.warn('business', 'expected an object')
  const col = isRec(b.colors) ? b.colors : {}
  const comp = isRec(raw.competitor) ? raw.competitor : {}
  const gap = isRec(raw.gap) ? raw.gap : {}
  const sw = isRec(raw.site_wedge) ? raw.site_wedge : {}
  const vd = isRec(raw.voice_demo) ? raw.voice_demo : {}
  const lm = isRec(raw.loom) ? raw.loom : {}
  const mt = isRec(raw.meta) ? raw.meta : {}

  const name = str(c, 'business.name', b.name, '', 120)
  if (name === '') c.warn('business.name', 'missing, the demo will say "Your business"')
  const displayName = name || 'Your business'
  const ownerFull = str(c, 'business.owner_full_name', b.owner_full_name, '', 120)
  let ownerFirst = str(c, 'business.owner_first_name', b.owner_first_name, '', 60)
  if (ownerFirst === '' && ownerFull !== '') ownerFirst = ownerFull.split(/\s+/)[0] ?? ''

  let low = num(c, 'gap.estimate_low', gap.estimate_low, 0, 10_000_000)
  let high = num(c, 'gap.estimate_high', gap.estimate_high, 0, 10_000_000)
  if (low !== null && high !== null && low > high) {
    c.warn('gap.estimate_low', 'low is above high, estimate hidden')
    low = null
    high = null
  }
  if ((low === null) !== (high === null)) {
    c.warn('gap.estimate_low', 'needs both low and high, estimate hidden')
    low = null
    high = null
  }
  const sources = strList(c, 'gap.sources', gap.sources, 20)
  if (low !== null && sources.length === 0) {
    c.warn('gap.sources', 'estimate has no sources listed; add where each number came from')
  }

  const mods = parseModuleList(c, 'modules', raw.modules)
  if (mods.length === 0) c.warn('modules', `none valid, defaulting to ${DEFAULT_MODULES.join(', ')}`)

  const prospect: Prospect = {
    slug,
    business: {
      name: displayName,
      legal_name: str(c, 'business.legal_name', b.legal_name, '', 160),
      owner_first_name: ownerFirst,
      owner_full_name: ownerFull,
      logo_url: url(c, 'business.logo_url', b.logo_url),
      logo_fallback_text: str(c, 'business.logo_fallback_text', b.logo_fallback_text, '', 60) || displayName,
      colors: {
        primary: color(c, 'business.colors.primary', col.primary, NEUTRAL_COLORS.primary),
        accent: color(c, 'business.colors.accent', col.accent, NEUTRAL_COLORS.accent),
        background: color(c, 'business.colors.background', col.background, NEUTRAL_COLORS.background),
        text: color(c, 'business.colors.text', col.text, NEUTRAL_COLORS.text),
      },
      phone_display: str(c, 'business.phone_display', b.phone_display, '', 40),
      website: url(c, 'business.website', b.website),
      city: str(c, 'business.city', b.city, '', 80),
      metro: str(c, 'business.metro', b.metro, '', 80),
      service_area: strList(c, 'business.service_area', b.service_area, 20),
      specialties: strList(c, 'business.specialties', b.specialties, 12),
      rating: num(c, 'business.rating', b.rating, 0, 5),
      review_count: num(c, 'business.review_count', b.review_count, 0, 1_000_000),
      project_photos: strList(c, 'business.project_photos', b.project_photos, 12)
        .map((u) => safeUrl(u))
        .filter(Boolean),
    },
    competitor: {
      name: str(c, 'competitor.name', comp.name, '', 120),
      anonymize_in_public: bool(c, 'competitor.anonymize_in_public', comp.anonymize_in_public, true),
      meta_ads_active: num(c, 'competitor.meta_ads_active', comp.meta_ads_active, 0, 100_000),
      longest_running_ad_start: dateStr(c, 'competitor.longest_running_ad_start', comp.longest_running_ad_start),
      months_running: num(c, 'competitor.months_running', comp.months_running, 0, 600),
      prospect_meta_ads_active: num(c, 'competitor.prospect_meta_ads_active', comp.prospect_meta_ads_active === false ? 0 : comp.prospect_meta_ads_active, 0, 100_000),
      ads: ads(c, 'competitor.ads', comp.ads),
      custom_ads_for_prospect: ads(c, 'competitor.custom_ads_for_prospect', comp.custom_ads_for_prospect),
    },
    gap: {
      missed_calls_per_month: num(c, 'gap.missed_calls_per_month', gap.missed_calls_per_month, 0, 100_000),
      quotes_sent_per_month: num(c, 'gap.quotes_sent_per_month', gap.quotes_sent_per_month, 0, 100_000),
      avg_job_value: num(c, 'gap.avg_job_value', gap.avg_job_value, 0, 10_000_000),
      estimate_low: low,
      estimate_high: high,
      estimate_basis: str(c, 'gap.estimate_basis', gap.estimate_basis, '', 400) || DEFAULT_ESTIMATE_BASIS,
      sources,
    },
    modules: mods.length ? mods : DEFAULT_MODULES,
    site_wedge: {
      enabled: bool(c, 'site_wedge.enabled', sw.enabled, false),
      room_remodel_preview: bool(c, 'site_wedge.room_remodel_preview', sw.room_remodel_preview, false),
      sample_rooms: strList(c, 'site_wedge.sample_rooms', sw.sample_rooms, 6),
    },
    voice_demo: {
      enabled: bool(c, 'voice_demo.enabled', vd.enabled, false),
      test_number_display: str(c, 'voice_demo.test_number_display', vd.test_number_display, '', 40),
    },
    loom: { url: url(c, 'loom.url', lm.url), recorded_on: dateStr(c, 'loom.recorded_on', lm.recorded_on) },
    meta: {
      prepared_by: str(c, 'meta.prepared_by', mt.prepared_by, '', 80),
      data_checked_on: dateStr(c, 'meta.data_checked_on', mt.data_checked_on),
      is_sample: bool(c, 'meta.is_sample', mt.is_sample, false),
      site_speed: siteSpeed(c, mt),
    },
  }
  return { ok: true, prospect, issues: c.issues }
}

/** Reads meta.site_speed, or the evidence block of meta.primary_problem when it is a site-speed finding. */
function siteSpeed(c: Ctx, mt: Rec): SiteSpeed | null {
  const pp = isRec(mt.primary_problem) ? mt.primary_problem : null
  const ev = isRec(mt.site_speed) ? mt.site_speed : pp && isRec(pp.evidence) ? pp.evidence : null
  if (!ev) return null
  const pick = (a: string, b: string) => (ev[a] !== undefined ? ev[a] : ev[b])
  const out: SiteSpeed = {
    problem: str(c, 'meta.site_speed.problem', (isRec(mt.site_speed) ? mt.site_speed.problem : pp?.name) ?? 'Slow mobile website', 'Slow mobile website', 120),
    pagespeed_mobile: num(c, 'meta.site_speed.pagespeed_mobile', pick('pagespeed_mobile', 'pagespeed_mobile_performance'), 0, 100),
    lcp_seconds: num(c, 'meta.site_speed.lcp_seconds', ev.lcp_seconds, 0, 120),
    cls: num(c, 'meta.site_speed.cls', ev.cls, 0, 100),
    page_weight_kib: num(c, 'meta.site_speed.page_weight_kib', ev.page_weight_kib, 0, 10_000_000),
    checked_at: str(c, 'meta.site_speed.checked_at', ev.checked_at, '', 40).slice(0, 10),
    report_url: url(c, 'meta.site_speed.report_url', ev.report_url),
  }
  return out.pagespeed_mobile === null && out.lcp_seconds === null ? null : out
}

/** ?show=a,b overrides the modules list. Invalid names are ignored; if none are valid the list is used. */
export function resolveModules(prospect: Prospect, show: string | null | undefined): ModuleId[] {
  if (show) {
    const parts = show === 'all' ? 'all' : show.split(',').map((s) => s.trim())
    const picked = parseModuleList(null, 'show', parts)
    if (picked.length) return picked
  }
  return prospect.modules.length ? prospect.modules : DEFAULT_MODULES
}

export function hasGapEstimate(p: Prospect): boolean {
  return p.gap.estimate_low !== null && p.gap.estimate_high !== null
}
