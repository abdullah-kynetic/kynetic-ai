import { z } from 'zod';
import {
  BATCH_SIZE,
  EXCLUDED_NAME_PATTERNS,
  EXCLUDED_STATES,
  PROBLEMS,
  PROBLEM_IDS,
  type ProblemId
} from './constants';
import { parseCsv } from './csv';

// Problem-scan import (Tools/problem-scan output). The scan's JSON is the full record; the ranking CSV
// is the shorter list. Both become the same problem card, which pre-fills the demo form.

export type Strength = 'Strong' | 'Medium' | 'Weak' | 'None' | 'Unknown';
export type EvidenceItem = { url: string; date?: string; note?: string };

export type ProblemCard = {
  name: string;
  website: string;
  metro: string;
  city: string;
  state: string;
  rank: number | null;
  batch: number | null;
  mainProblem: ProblemId;
  mainProblemName: string;
  mainEvidence: string;
  mainStrength: Strength;
  mainEvidenceItems: EvidenceItem[];
  secondProblem: ProblemId | null;
  secondEvidence: string;
  secondStrength: Strength;
  unknownProblems: ProblemId[];
  evidenceLinks: string[];
  scores: { main: number; second: number; business: number; fit: number | null };
  /** Public facts from the scan that the demo uses (review count, rating, PageSpeed, competitors). */
  facts: Record<string, unknown>;
  /** Set when the business already has a similar tool on its site. */
  existingToolNote: string | null;
  /** Set when this business cannot lead a demo. The reason is shown to Abdullah. */
  skipReason: string | null;
  source: 'scan_json' | 'ranking_csv' | 'manual';
};

const isProblemId = (v: unknown): v is ProblemId =>
  typeof v === 'string' && (PROBLEM_IDS as readonly string[]).includes(v);

const evidenceItem = z.object({
  url: z.string().default(''),
  date: z.string().optional(),
  note: z.string().optional()
});
const finding = z.object({
  found: z.string().default('unknown'),
  severity: z.number().default(0),
  strength: z.string().default('None'),
  evidence: z.array(evidenceItem).default([]),
  reason: z.string().default('')
});
const scanBusiness = z.object({
  row: z
    .object({
      name: z.string(),
      website: z.string().default(''),
      city: z.string().default(''),
      state: z.string().default(''),
      address: z.string().default(''),
      metro: z.string().default(''),
      fit_score: z.number().nullable().optional(),
      review_count: z.number().nullable().optional(),
      rating: z.number().nullable().optional()
    })
    .loose(),
  findings: z.record(z.string(), finding).default({}),
  signals: z.record(z.string(), z.unknown()).default({})
});
const rankingEntry = z
  .object({
    rank: z.number(),
    batch: z.number().optional(),
    name: z.string(),
    website: z.string().default(''),
    city: z.string().default(''),
    main_problem: z.string().default(''),
    main_problem_name: z.string().default(''),
    second_problem: z.string().nullish(),
    main_score: z.number().default(0),
    second_score: z.number().default(0),
    business_score: z.number().default(0),
    fit_score: z.number().nullable().optional(),
    main_evidence: z.string().default(''),
    second_evidence: z.string().default(''),
    unknown_problems: z.string().default(''),
    evidence_links: z.string().default(''),
    metro: z.string().default('')
  })
  .loose();
export const scanJsonSchema = z.object({
  metro: z.string().default(''),
  generated: z.string().default(''),
  gate_rejected: z.array(z.unknown()).default([]),
  businesses: z.array(scanBusiness),
  ranking: z.array(rankingEntry)
});
export type ScanJson = z.infer<typeof scanJsonSchema>;

function toStrength(s: string | undefined): Strength {
  if (s === 'Strong' || s === 'Medium' || s === 'Weak' || s === 'None') return s;
  return 'Unknown';
}

const splitList = (v: string, sep: string | RegExp) =>
  v
    .split(sep)
    .map((x) => x.trim())
    .filter(Boolean);

/** FL and OK are never prospects, and AM-1 Roofing is never a prospect. Returns the reason, or null. */
export function exclusionReason(c: {
  name: string;
  state?: string;
  address?: string;
}): string | null {
  const state = (c.state ?? '').trim().toUpperCase();
  if ((EXCLUDED_STATES as readonly string[]).includes(state))
    return `Business is in ${state} (not allowed)`;
  if (/,\s*(FL|OK)\b|\bflorida\b|\boklahoma\b/i.test(c.address ?? ''))
    return 'Business address is in FL or OK (not allowed)';
  if (EXCLUDED_NAME_PATTERNS.some((p) => p.test(c.name))) return 'AM-1 Roofing is never a prospect';
  return null;
}

const arr = (v: unknown) => (Array.isArray(v) ? v : []);

/** Notes a similar tool the business already has, from the scan's site and booking signals. */
export function existingToolNote(main: ProblemId, signals: Record<string, unknown>): string | null {
  const data = (k: string) =>
    ((signals[k] as { data?: Record<string, unknown> } | undefined)?.data ?? {}) as Record<
      string,
      unknown
    >;
  const site = data('site');
  const booking = data('booking');
  if (main === 'P7' && (booking.path === 'estimate_or_booking' || site.estimate_cta === true))
    return 'The site already has an estimate request path. Check it before building a calculator.';
  if (main === 'P1' && (arr(site.chat_widgets).length > 0 || booking.text_option === true))
    return 'The site already has a chat or text option. Check its reply behavior first.';
  if (main === 'P8' && arr(site.booking_tools).length > 0)
    return `The site already uses a booking tool (${arr(site.booking_tools).join(', ')}).`;
  return null;
}

/**
 * Decides whether a business can lead a demo. A main problem backed only by Weak evidence is never
 * used (problem-signal-map: never lead with a Weak signal). Returns the reason to skip, or null.
 */
export function leadSkipReason(card: {
  name: string;
  state?: string;
  address?: string;
  mainStrength: Strength;
  mainEvidence: string;
  mainProblem: string;
}): string | null {
  if (!isProblemId(card.mainProblem)) return 'Not enough data: no provable main problem';
  if (card.mainStrength === 'Weak')
    return 'Not enough data: the main problem has only Weak evidence, and a demo never leads with a Weak signal';
  if (card.mainStrength === 'None') return 'Not enough data: the main problem has no evidence';
  // A ranking CSV carries no strength. The scan words a hint as "hint only"; treat that as Weak.
  if (card.mainStrength === 'Unknown' && /\bhint only\b/i.test(card.mainEvidence))
    return 'Not enough data: the main problem is only a hint, not evidence';
  return exclusionReason(card);
}

export function cardsFromScanJson(raw: unknown): ProblemCard[] {
  const scan = scanJsonSchema.parse(raw);
  const byName = new Map(scan.businesses.map((b) => [b.row.name, b]));
  return scan.ranking.map((r) => {
    const biz = byName.get(r.name);
    const main = isProblemId(r.main_problem) ? r.main_problem : ('P1' as ProblemId);
    const second = isProblemId(r.second_problem) ? r.second_problem : null;
    const mainFinding = biz?.findings[main];
    const secondFinding = second ? biz?.findings[second] : undefined;
    const evidenceLinks = splitList(r.evidence_links, '|');
    const state = String(biz?.row.state ?? '');
    const card: ProblemCard = {
      name: r.name,
      website: r.website || (biz?.row.website ?? ''),
      metro: r.metro || (scan.metro ?? ''),
      city: r.city,
      state,
      rank: r.rank,
      batch: r.batch ?? Math.ceil(r.rank / BATCH_SIZE),
      mainProblem: main,
      mainProblemName: PROBLEMS[main].name,
      mainEvidence: r.main_evidence,
      mainStrength: mainFinding ? toStrength(mainFinding.strength) : 'Unknown',
      mainEvidenceItems: (mainFinding?.evidence ?? []).filter((e) => e.url),
      secondProblem: second,
      secondEvidence: r.second_evidence,
      secondStrength: secondFinding ? toStrength(secondFinding.strength) : 'Unknown',
      unknownProblems: splitList(r.unknown_problems, ',').filter(isProblemId),
      evidenceLinks,
      scores: {
        main: r.main_score,
        second: r.second_score,
        business: r.business_score,
        fit: r.fit_score ?? biz?.row.fit_score ?? null
      },
      facts: facts(biz),
      existingToolNote: biz ? existingToolNote(main, biz.signals) : null,
      skipReason: null,
      source: 'scan_json'
    };
    card.skipReason = leadSkipReason({ ...card, address: String(biz?.row.address ?? '') });
    return card;
  });
}

function facts(biz: z.infer<typeof scanBusiness> | undefined): Record<string, unknown> {
  if (!biz) return {};
  const d = (k: string) =>
    ((biz.signals[k] as { data?: Record<string, unknown> } | undefined)?.data ?? {}) as Record<
      string,
      unknown
    >;
  const reviews = d('reviews');
  const ps = d('pagespeed');
  return {
    reviewCount: reviews.review_count ?? biz.row.review_count ?? null,
    rating: reviews.rating ?? biz.row.rating ?? null,
    competitors: reviews.competitors ?? [],
    pagespeedMobile: ps.performance ?? null,
    lcpSeconds: ps.lcp_s ?? null
  };
}

/** The ranking CSV alone (no JSON): same card, but evidence strength is unknown. */
export function cardsFromRankingCsv(text: string): ProblemCard[] {
  return parseCsv(text).map((r) => {
    const rank = Number(r.rank) || 0;
    const main = isProblemId(r.main_problem) ? r.main_problem : ('P1' as ProblemId);
    const second = isProblemId(r.second_problem) ? r.second_problem : null;
    const card: ProblemCard = {
      name: r.name ?? '',
      website: r.website ?? '',
      metro: r.metro ?? '',
      city: r.city ?? '',
      state: r.state ?? '',
      rank: rank || null,
      batch: Number(r.batch) || (rank ? Math.ceil(rank / BATCH_SIZE) : null),
      mainProblem: main,
      mainProblemName: PROBLEMS[main].name,
      mainEvidence: r.main_evidence ?? '',
      mainStrength: 'Unknown',
      mainEvidenceItems: [],
      secondProblem: second,
      secondEvidence: r.second_evidence ?? '',
      secondStrength: 'Unknown',
      unknownProblems: splitList(r.unknown_problems ?? '', ',').filter(isProblemId),
      evidenceLinks: splitList(r.evidence_links ?? '', '|'),
      scores: {
        main: Number(r.main_score) || 0,
        second: Number(r.second_score) || 0,
        business: Number(r.business_score) || 0,
        fit: r.fit_score ? Number(r.fit_score) : null
      },
      facts: {},
      existingToolNote: null,
      skipReason: null,
      source: 'ranking_csv'
    };
    card.skipReason = isProblemId(r.main_problem)
      ? leadSkipReason(card)
      : 'Not enough data: no provable main problem';
    return card;
  });
}

/** Splits cards into batches of 5 by rank (batch 1 = ranks 1 to 5, batch 2 = ranks 6 to 10). */
export function batchOf(cards: ProblemCard[], batch: number): ProblemCard[] {
  const lo = (batch - 1) * BATCH_SIZE + 1;
  const hi = batch * BATCH_SIZE;
  return cards
    .filter((c) => c.rank !== null && c.rank >= lo && c.rank <= hi)
    .toSorted((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
}

export type BatchPlan = {
  toQueue: ProblemCard[];
  skipped: { card: ProblemCard; reason: string }[];
};

/** Cards that can be built now, and the ones skipped with the reason. A skipped card is never backfilled. */
export function planBatch(cards: ProblemCard[], batch: number): BatchPlan {
  const inBatch = batchOf(cards, batch);
  return {
    toQueue: inBatch.filter((c) => !c.skipReason),
    skipped: inBatch.filter((c) => c.skipReason).map((card) => ({ card, reason: card.skipReason! }))
  };
}

/** A card for the manual form path (no scan). */
export function manualCard(input: {
  name: string;
  website: string;
  metro: string;
  mainProblem: ProblemId;
}): ProblemCard {
  return {
    name: input.name,
    website: input.website,
    metro: input.metro,
    city: '',
    state: '',
    rank: null,
    batch: null,
    mainProblem: input.mainProblem,
    mainProblemName: PROBLEMS[input.mainProblem].name,
    mainEvidence: '',
    mainStrength: 'Unknown',
    mainEvidenceItems: [],
    secondProblem: null,
    secondEvidence: '',
    secondStrength: 'Unknown',
    unknownProblems: [],
    evidenceLinks: [],
    scores: { main: 0, second: 0, business: 0, fit: null },
    facts: {},
    existingToolNote: null,
    skipReason: null,
    source: 'manual'
  };
}
