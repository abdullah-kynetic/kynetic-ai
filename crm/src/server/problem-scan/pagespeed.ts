import { evidence, normUrl, today, type PassiveFetcher } from './passive';
import type { CollectorResult } from './types';

// PageSpeed Insights API v5, mobile, free key. Without a key the check is skipped and the keyless API is
// never called. A 429 is recorded as unknown and is not retried.

const API = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';

export type PageSpeedData = {
  performance: number | null;
  lcpS: number | null;
  cls: number | null;
  tbtMs: number | null;
  fetchTime?: string;
  skipped?: boolean;
};

export function pageSpeedUrl(site: string, key: string): string {
  const q = new URLSearchParams({
    url: normUrl(site),
    strategy: 'mobile',
    category: 'performance',
    key
  });
  return `${API}?${q.toString()}`;
}

type Lh = {
  lighthouseResult?: {
    categories?: { performance?: { score?: number | null } };
    audits?: Record<string, { numericValue?: number } | undefined>;
    fetchTime?: string;
  };
};

const r = (v: number | undefined, d: number) => (v === undefined ? null : Number(v.toFixed(d)));

export function parsePageSpeed(payload: Lh): PageSpeedData {
  const lh = payload.lighthouseResult ?? {};
  const score = lh.categories?.performance?.score;
  const num = (k: string) => lh.audits?.[k]?.numericValue;
  return {
    performance: score === undefined || score === null ? null : Math.round(score * 100),
    lcpS: r(
      num('largest-contentful-paint') === undefined
        ? undefined
        : num('largest-contentful-paint')! / 1000,
      2
    ),
    cls: r(num('cumulative-layout-shift'), 3),
    tbtMs: r(num('total-blocking-time'), 0),
    fetchTime: lh.fetchTime
  };
}

export async function collectPageSpeed(
  input: { website: string },
  fetcher: PassiveFetcher,
  key: string | undefined,
  now: Date = new Date()
): Promise<CollectorResult<Partial<PageSpeedData>>> {
  const checkedAt = today(now);
  const base = { collector: 'pagespeed' as const, checkedAt };
  if (!input.website.trim())
    return { ...base, status: 'unknown', data: {}, evidence: [], note: 'no website' };
  if (!key)
    return {
      ...base,
      status: 'unknown',
      data: { skipped: true },
      evidence: [],
      note: 'skipped: no GOOGLE_PAGESPEED_API_KEY set; the keyless API is not called'
    };
  const page = await fetcher(pageSpeedUrl(input.website, key), { timeoutMs: 90_000 });
  if (page.status !== 200)
    return {
      ...base,
      status: 'unknown',
      data: {},
      evidence: [],
      note: `PageSpeed API returned ${page.status}${page.status === 429 ? ' (quota)' : ''}`
    };
  let data: PageSpeedData;
  try {
    data = parsePageSpeed(JSON.parse(page.text) as Lh);
  } catch {
    return { ...base, status: 'error', data: {}, evidence: [], note: 'unreadable API response' };
  }
  if (data.performance === null)
    return {
      ...base,
      status: 'unknown',
      data,
      evidence: [],
      note: 'no performance score returned'
    };
  return {
    ...base,
    status: 'ok',
    data,
    evidence: [
      evidence(
        `https://pagespeed.web.dev/analysis?url=${encodeURIComponent(normUrl(input.website))}`,
        'PageSpeed Insights mobile run',
        data.fetchTime?.slice(0, 10) || checkedAt
      )
    ],
    note: ''
  };
}
