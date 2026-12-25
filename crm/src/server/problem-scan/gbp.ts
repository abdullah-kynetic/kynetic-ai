import { today } from './passive';
import type { SiteData } from './site';
import type { CollectorResult, Evidence, ScanInput } from './types';

// Public Google Business Profile fields where visible without a paid API or a Google page scrape.
// Order: fields entered from an earlier free run, then the site's own schema.org LocalBusiness data.
// Photos, posts and services stay unknown unless supplied.

export type GbpData = {
  photos?: number;
  postsLast90d?: number;
  hours?: boolean | string;
  categories?: string[];
  services?: string[];
  primaryCategory?: string;
  siteSchemaRating?: unknown;
};

export function collectGbp(
  input: Pick<ScanInput, 'gbp' | 'category'>,
  site: CollectorResult<Partial<SiteData>>,
  now: Date = new Date()
): CollectorResult<GbpData> {
  const checkedAt = today(now);
  const data: GbpData = {};
  const ev: Evidence[] = [];
  const s = input.gbp ?? {};
  if (s.photos !== undefined) data.photos = s.photos;
  if (s.postsLast90d !== undefined) data.postsLast90d = s.postsLast90d;
  if (s.hours !== undefined) data.hours = s.hours;
  if (s.categories) data.categories = s.categories;
  if (s.services) data.services = s.services;
  const ld = site.status === 'ok' ? (site.data.jsonLd ?? {}) : {};
  if (Object.keys(ld).length) {
    if ((ld.openingHours || ld.openingHoursSpecification) && data.hours === undefined)
      data.hours = 'listed on site schema';
    if (ld.aggregateRating) data.siteSchemaRating = ld.aggregateRating;
    if (site.evidence[0])
      ev.push({
        url: site.evidence[0].url,
        date: checkedAt,
        note: 'schema.org LocalBusiness data on the site'
      });
  }
  if (input.category) data.primaryCategory = input.category;
  const visible = ['photos', 'postsLast90d', 'hours', 'categories', 'services'].some(
    (k) => (data as Record<string, unknown>)[k] !== undefined
  );
  return {
    collector: 'gbp',
    status: visible ? 'ok' : 'unknown',
    checkedAt,
    data,
    evidence: ev,
    note: visible
      ? ''
      : 'photos, posts and services are not visible without a Maps read; enter them to fill'
  };
}
