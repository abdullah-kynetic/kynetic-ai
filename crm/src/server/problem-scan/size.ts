import { today } from './passive';
import type { SiteData } from './site';
import type { CollectorResult, ScanInput } from './types';

// Size and ability-to-pay signals, each with its source. A missing signal stays out (never counted as 0).
// LinkedIn staff comes only from the lead row (no LinkedIn reads); permits only from a supplied city file.

export const SIZE_SIGNALS = [
  'review_count',
  'active_meta_ads',
  'years_in_business',
  'linkedin_staff',
  'locations',
  'permits'
] as const;
export type SizeSignal = (typeof SIZE_SIGNALS)[number];

const CAPS: Record<Exclude<SizeSignal, 'review_count'>, number> = {
  active_meta_ads: 10,
  years_in_business: 25,
  linkedin_staff: 20,
  locations: 4,
  permits: 50
};

export function normalize(signal: SizeSignal, value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (signal === 'review_count') return Math.min(1, Math.log10(1 + value) / Math.log10(1 + 600));
  return Math.min(1, Math.max(0, value / CAPS[signal]));
}

/** Mean of the normalized signals that exist; missing ones are left out. */
export function sizeScore(signals: Partial<Record<SizeSignal, number | null>>): {
  score: number;
  used: SizeSignal[];
} {
  const vals = SIZE_SIGNALS.flatMap((k) => {
    const n = normalize(k, signals[k]);
    return n === null ? [] : [[k, n] as const];
  });
  if (!vals.length) return { score: 0, used: [] };
  return {
    score: Number((vals.reduce((a, [, n]) => a + n, 0) / vals.length).toFixed(4)),
    used: vals.map(([k]) => k).toSorted()
  };
}

export function yearsFromSite(
  site: Partial<SiteData>,
  thisYear: number
): { years: number; source: string } | null {
  const fd = String(site.jsonLd?.foundingDate ?? '').slice(0, 4);
  if (/^\d{4}$/.test(fd) && Number(fd) > 1900 && Number(fd) <= thisYear)
    return { years: thisYear - Number(fd), source: 'site schema foundingDate' };
  const y = site.yearSignals ?? {};
  if (y.foundedYear) return { years: thisYear - y.foundedYear, source: "site 'since' year" };
  if (y.yearsClaimed) return { years: y.yearsClaimed, source: "site 'years of experience' claim" };
  if (y.copyrightFirstYear)
    return {
      years: thisYear - y.copyrightFirstYear,
      source: 'site copyright range start (lower bound)'
    };
  // A single copyright year is only when the page was last updated; it says nothing about age.
  return null;
}

export type SizeData = {
  signals: Partial<Record<SizeSignal, number>>;
  sources: Partial<Record<SizeSignal, string>>;
  missing: SizeSignal[];
};

export function collectSize(
  input: ScanInput,
  site: CollectorResult<Partial<SiteData>>,
  now: Date = new Date()
): CollectorResult<SizeData> {
  const signals: SizeData['signals'] = {};
  const sources: SizeData['sources'] = {};
  const thisYear = now.getUTCFullYear();
  if (input.reviewCount !== null) {
    signals.review_count = input.reviewCount;
    sources.review_count = 'lead row (Google review count)';
  }
  if (input.ads) {
    signals.active_meta_ads = input.ads.selfActiveAds;
    sources.active_meta_ads = 'Meta Ad Library checked by hand';
  }
  if (input.registeredYear) {
    signals.years_in_business = thisYear - input.registeredYear;
    sources.years_in_business = 'state registration year (lead row)';
  } else if (site.status === 'ok') {
    const y = yearsFromSite(site.data, thisYear);
    if (y) {
      signals.years_in_business = y.years;
      sources.years_in_business = y.source;
    }
  }
  if (input.linkedinStaff != null) {
    signals.linkedin_staff = input.linkedinStaff;
    sources.linkedin_staff = 'lead row (LinkedIn staff count)';
  }
  if (input.locations != null) {
    signals.locations = input.locations;
    sources.locations = 'lead row';
  }
  if (input.permits != null) {
    signals.permits = input.permits;
    sources.permits = 'city permit data supplied for the run';
  }
  return {
    collector: 'size',
    status: Object.keys(signals).length ? 'ok' : 'unknown',
    checkedAt: today(now),
    data: { signals, sources, missing: SIZE_SIGNALS.filter((k) => signals[k] === undefined) },
    evidence: [],
    note: ''
  };
}
