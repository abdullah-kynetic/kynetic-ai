import type { Prospect } from './schema'

/** Neutral derived values used by the demo modules. Fallbacks are generic constants, never another prospect's data. */
export function facts(p: Prospect) {
  const b = p.business
  const spec = b.specialties[0] ?? 'remodel'
  const specs = b.specialties.length ? b.specialties : ['remodel']
  const avg = p.gap.avg_job_value ?? 25000
  return {
    biz: b.name,
    owner: b.owner_first_name || 'there',
    city: b.city || 'your area',
    metro: b.metro || b.city || 'your metro',
    spec,
    specs,
    avg,
    phone: b.phone_display || '(555) 010-0100',
    missed: p.gap.missed_calls_per_month ?? 12,
    quotes: p.gap.quotes_sent_per_month ?? 10,
    rating: b.rating,
    reviews: b.review_count,
    area: b.service_area.length ? b.service_area : [b.city || 'your area'],
  }
}

/** Fake first names with an initial. Fixed list so every render is identical. */
export const PEOPLE = ['Maria R.', 'James T.', 'Priya K.', 'Chris L.', 'Ana G.', 'Tom W.', 'Lena S.', 'Omar B.']
export const jobs = (spec: string) => [
  `${spec} remodel`,
  `${spec} update`,
  `${spec} refresh`,
  `${spec} remodel`,
  `${spec} upgrade`,
  `${spec} remodel`,
]
