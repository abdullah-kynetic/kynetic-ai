import { evidence, today } from './passive';
import type { CollectorResult, ProblemId, SuppliedReview } from './types';

// Reviews: count and rating against 3 to 5 same-category competitors in the metro, plus date, pace, owner
// reply share and complaint phrases when review rows were supplied from an earlier free run. Nothing here
// loads a Google page, so there is no live call.

export const COMPLAINTS: Partial<Record<ProblemId, RegExp>> = {
  P1: /slow\s+(to\s+)?(respon|repl|get\s+back)|took\s+(days|weeks|forever|a\s+long\s+time)\s+to\s+(get\s+back|respond|reply|call)|hard\s+to\s+(reach|get\s+(a\s+hold|ahold))|never\s+(got|heard)\s+back|no\s+response|didn.?t\s+respond|unresponsive|poor\s+communication|slow\s+response|lack\s+of\s+communication/i,
  P2: /never\s+(called|call)\s+(me\s+)?back|didn.?t\s+return\s+(my\s+|our\s+)?(calls?|phone)|no\s*(one|body)\s+answer|went\s+to\s+voicemail|couldn.?t\s+(get\s+)?(a\s+hold|through|reach)|never\s+answer|won.?t\s+answer|calls?\s+(went|go)\s+unanswered|left\s+(several\s+|multiple\s+)?(messages|voicemails?)/i,
  P3: /never\s+(got|received|sent|heard)\s+.{0,25}(quote|estimate|proposal)|quote\s+never|estimate\s+never|never\s+follow(ed)?[\s-]*up|no\s+follow[\s-]*up|had\s+to\s+chase|chasing\s+(them|him|her)|ghost(ed)?|never\s+sent\s+(the\s+)?(bid|quote|estimate)/i,
  P12: /no[\s-]*show|missed\s+(our\s+|the\s+|my\s+)?(appointment|estimate)|didn.?t\s+show\s+up|never\s+showed|never\s+came\s+(out|to|for|by)|stood\s+(me|us)\s+up/i
};

export type ComplaintHit = { count: number; examples: { date: string | null; quote: string }[] };
export type ReviewsData = {
  reviewCount: number | null;
  rating: number | null;
  competitors: { name: string; reviewCount: number; rating?: number | null }[];
  competitorCount: number;
  competitorMedianReviews?: number;
  ratioToMedian?: number | null;
  reviewsSupplied: number;
  newestReviewDate?: string;
  daysSinceNewest?: number;
  reviewsLast12m?: number;
  pacePerMonth?: number;
  recentSampleSize?: number;
  ownerReplyShare?: number | null;
  lowReviews?: number;
  unansweredLow?: number;
  complaints?: Partial<Record<ProblemId, ComplaintHit>>;
};

const median = (xs: number[]) => {
  const s = xs.toSorted((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const parseDate = (s: string | undefined) => {
  if (!s) return null;
  const d = new Date(`${s.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};

const DAY = 86_400_000;

/** Pure: review rows in, review signals out. */
export function analyzeReviews(reviews: SuppliedReview[], now: Date = new Date()) {
  const rs = reviews.map((r) => ({
    date: parseDate(r.date),
    rating: r.rating,
    text: r.text ?? '',
    reply: !!r.ownerReply
  }));
  const out: Partial<ReviewsData> = { reviewsSupplied: rs.length };
  if (!rs.length) return out;
  const dated = rs.filter((r) => r.date) as ((typeof rs)[number] & { date: Date })[];
  const age = (d: Date) => Math.floor((now.getTime() - d.getTime()) / DAY);
  let recent = rs.slice(0, 20);
  if (dated.length) {
    const newest = dated.reduce((a, b) => (a.date > b.date ? a : b)).date;
    out.newestReviewDate = newest.toISOString().slice(0, 10);
    out.daysSinceNewest = age(newest);
    const last12 = dated.filter((r) => age(r.date) <= 365);
    out.reviewsLast12m = last12.length;
    out.pacePerMonth = Number((last12.length / 12).toFixed(2));
    recent = last12.length ? last12 : dated.slice(0, 20);
  }
  out.recentSampleSize = recent.length;
  out.ownerReplyShare = recent.length
    ? Number((recent.filter((r) => r.reply).length / recent.length).toFixed(2))
    : null;
  const low = rs.filter((r) => typeof r.rating === 'number' && r.rating <= 3);
  out.lowReviews = low.length;
  out.unansweredLow = low.filter((r) => !r.reply).length;
  const complaints: Partial<Record<ProblemId, ComplaintHit>> = {};
  for (const [pid, rx] of Object.entries(COMPLAINTS) as [ProblemId, RegExp][]) {
    // An owner reply does not remove a complaint; it only shows the owner saw it.
    const hits = rs.filter((r) => rx.test(r.text));
    complaints[pid] = {
      count: hits.length,
      examples: hits.slice(0, 3).map((h) => ({
        date: h.date ? h.date.toISOString().slice(0, 10) : null,
        quote: h.text.slice(0, 160)
      }))
    };
  }
  out.complaints = complaints;
  return out;
}

export function compareToCompetitors(
  own: { reviewCount: number | null },
  competitors: { name: string; reviewCount: number; rating?: number | null }[]
) {
  const counts = competitors.map((c) => c.reviewCount).filter((n) => n > 0);
  const out: Partial<ReviewsData> = { competitors, competitorCount: counts.length };
  if (counts.length >= 3 && own.reviewCount) {
    const med = median(counts);
    out.competitorMedianReviews = med;
    out.ratioToMedian = med ? Number((own.reviewCount / med).toFixed(2)) : null;
  }
  return out;
}

/**
 * Same category and metro, not this business. 3 to 5 are kept: same city first, then the closest review
 * count on a log scale. `pool` comes from other scans in the same metro, or from the manual list.
 */
export function pickCompetitors(
  me: { name: string; reviewCount: number | null; city?: string },
  pool: { name: string; reviewCount: number; rating?: number | null; city?: string }[],
  n = 5
) {
  const mine = me.reviewCount || 1;
  return pool
    .filter((p) => p.name.toLowerCase() !== me.name.toLowerCase() && p.reviewCount > 0)
    .toSorted((a, b) => {
      const ca = (a.city ?? '').toLowerCase() === (me.city ?? '').toLowerCase() ? 0 : 1;
      const cb = (b.city ?? '').toLowerCase() === (me.city ?? '').toLowerCase() ? 0 : 1;
      return (
        ca - cb ||
        Math.abs(Math.log(a.reviewCount / mine)) - Math.abs(Math.log(b.reviewCount / mine))
      );
    })
    .slice(0, n)
    .map((p) => ({ name: p.name, reviewCount: p.reviewCount, rating: p.rating ?? null }));
}

export function collectReviews(
  input: {
    name: string;
    city?: string;
    reviewCount: number | null;
    rating: number | null;
    reviews?: SuppliedReview[];
  },
  competitors: { name: string; reviewCount: number; rating?: number | null }[],
  now: Date = new Date()
): CollectorResult<Partial<ReviewsData>> {
  const checkedAt = today(now);
  if (input.reviewCount === null && input.rating === null)
    return {
      collector: 'reviews',
      status: 'unknown',
      checkedAt,
      data: {},
      evidence: [],
      note: 'no review data in the lead row'
    };
  const data: Partial<ReviewsData> = {
    reviewCount: input.reviewCount,
    rating: input.rating,
    reviewsSupplied: 0,
    ...compareToCompetitors({ reviewCount: input.reviewCount }, competitors)
  };
  if (input.reviews?.length) Object.assign(data, analyzeReviews(input.reviews, now));
  const q = encodeURIComponent(`${input.name} ${input.city ?? ''}`.trim());
  return {
    collector: 'reviews',
    status: 'ok',
    checkedAt,
    data,
    evidence: [
      evidence(
        `https://www.google.com/maps/search/?api=1&query=${q}`,
        'Google review count and rating as entered (link to check by hand; not fetched)',
        checkedAt
      )
    ],
    note: input.reviews?.length
      ? ''
      : 'review dates, owner replies and text not supplied; review pace, unanswered reviews and review-text signals stay unknown'
  };
}
