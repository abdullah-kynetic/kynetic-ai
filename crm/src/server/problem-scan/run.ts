import { AppError } from '../errors';
import { collectAds } from './ads';
import { buildCard, type ScanCard } from './card';
import { detect } from './detector';
import { collectGbp } from './gbp';
import { collectJobs } from './jobs';
import { collectPageSpeed } from './pagespeed';
import type { CertFetcher, PassiveFetcher } from './passive';
import { collectReviews, pickCompetitors } from './reviews';
import { collectSearch } from './search';
import { collectSiteHealth } from './sitehealth';
import { collectTech } from './tech';
import { collectUnlighthouse, type UnlighthouseDeps } from './unlighthouse';
import { fitGateReasons, fitScore, hardExclusion } from './score';
import { bookingPath, collectSite } from './site';
import { collectSize } from './size';
import { sizeScore } from './size';
import type { Findings, ScanInput, Signals } from './types';

// Orchestrates one scan: free passive collectors, then the detector. The only network access is the
// injected PassiveFetcher (GET only). Nothing here can contact a business.

export type ScanDeps = {
  fetcher: PassiveFetcher;
  /** Free PageSpeed key; unset skips that check. */
  pageSpeedKey?: string;
  /** Same-metro businesses already scanned or entered, used for the competitor comparison. */
  competitorPool?: { name: string; reviewCount: number; rating?: number | null; city?: string }[];
  /** Reads the public TLS certificate (one handshake). Unset: the certificate is left unknown. */
  certFetcher?: CertFetcher;
  /** Whole-site Lighthouse scan. Unset or `enabled: false`: reported as skipped. */
  unlighthouse?: UnlighthouseDeps;
  /** Skip the public web search lookups (jobs, local search rank). */
  search?: boolean;
  now?: Date;
};

export type ScanOutcome = {
  signals: Signals;
  findings: Findings;
  fitPassed: boolean;
  fitReasons: string[];
  fitScore: number;
  sizeSignals: Record<string, number>;
  sizeScore: number;
  card: ScanCard;
};

export async function runScan(
  scanId: string,
  input: ScanInput,
  deps: ScanDeps
): Promise<ScanOutcome> {
  // Hard rules first, before any read: FL, OK and AM-1 Roofing are never scanned.
  const hard = hardExclusion(input);
  if (hard) throw new AppError('VALIDATION_FAILED', { message: hard });
  const now = deps.now ?? new Date();
  const { fetcher } = deps;

  const site = await collectSite({ website: input.website }, fetcher, now);
  const booking = bookingPath(site);
  const health = await collectSiteHealth(
    { website: input.website },
    fetcher,
    deps.certFetcher,
    now
  );
  const tech = collectTech({ website: input.website }, health.page, now);
  const [pagespeed, unlighthouse, jobs, search] = await Promise.all([
    collectPageSpeed({ website: input.website }, fetcher, deps.pageSpeedKey, now),
    collectUnlighthouse({ website: input.website }, deps.unlighthouse ?? { enabled: false }, now),
    collectJobs({ name: input.name, website: input.website, city: input.city }, fetcher, {
      search: deps.search,
      careersLinks: site.status === 'ok' ? site.data.careersLinks : [],
      now
    }),
    deps.search === false
      ? Promise.resolve(undefined)
      : collectSearch(
          { website: input.website, city: input.city, category: input.category },
          fetcher,
          now
        )
  ]);
  const manual = input.competitors ?? [];
  const pool = manual.length >= 3 ? manual : [...manual, ...(deps.competitorPool ?? [])];
  const competitors = pickCompetitors(
    { name: input.name, reviewCount: input.reviewCount, city: input.city },
    pool
  );
  const reviews = collectReviews(
    {
      name: input.name,
      city: input.city,
      reviewCount: input.reviewCount,
      rating: input.rating,
      reviews: input.reviews
    },
    competitors,
    now
  );
  const ads = collectAds(input, now);
  const gbp = collectGbp(input, site, now);
  const size = collectSize(input, site, now);
  const signals: Signals = {
    site,
    booking,
    pagespeed,
    sitehealth: health.result,
    tech,
    unlighthouse,
    reviews,
    ads,
    gbp,
    jobs,
    size
  };
  if (search) signals.search = search;
  const findings = detect(signals, { phoneLineType: input.phoneLineType });
  const reasons = fitGateReasons(input, input.metro);
  const sizeMap = (size.data.signals ?? {}) as Record<string, number>;
  const sz = sizeScore(sizeMap).score;
  const fs = fitScore(input);
  const card = buildCard({
    scanId,
    input,
    signals,
    findings,
    fitScore: fs,
    fitReasons: reasons,
    sizeScore: sz,
    now
  });
  return {
    signals,
    findings,
    fitPassed: reasons.length === 0,
    fitReasons: reasons,
    fitScore: fs,
    sizeSignals: sizeMap,
    sizeScore: sz,
    card
  };
}
