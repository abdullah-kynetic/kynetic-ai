import { evidence, today } from './passive';
import type { CollectorResult, ScanInput } from './types';

// Meta Ad Library collector.
//
// TODO(Treg): the automatic check goes through Treg, which is not available right now (Dec 25, 2026
// instruction). This collector is a STUB: it opens no connection and calls no Treg, Apify or Crawlfox
// endpoint. P9 is "unknown" unless a person checked the public Meta Ad Library site by hand and entered
// the numbers on the scan input (`ads`). When Treg is back, replace `collectAds` with a collector that
// takes a PassiveFetcher-style client and keeps the same CollectorResult shape; the detector (rule P9) and
// the tests already read this shape.

export type AdsData = {
  self: { activeAds: number };
  competitors: { name: string; activeAds: number; longestRunningDays?: number }[];
  competitorsChecked: number;
};

export function collectAds(
  input: Pick<ScanInput, 'name' | 'ads'>,
  now: Date = new Date()
): CollectorResult<Partial<AdsData>> {
  const checkedAt = today(now);
  if (!input.ads)
    return {
      collector: 'ads',
      status: 'unknown',
      checkedAt,
      data: {},
      evidence: [],
      note: 'Meta Ad Library check is stubbed (automatic check unavailable): check the site by hand and enter the numbers'
    };
  const q = encodeURIComponent(input.name);
  return {
    collector: 'ads',
    status: 'ok',
    checkedAt,
    data: {
      self: { activeAds: input.ads.selfActiveAds },
      competitors: input.ads.competitors,
      competitorsChecked: input.ads.competitors.length
    },
    evidence: [
      evidence(
        `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=US&q=${q}`,
        'Meta Ad Library checked by hand (numbers entered by a person)',
        checkedAt
      )
    ],
    note: ''
  };
}
