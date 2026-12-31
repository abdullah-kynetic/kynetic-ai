// SPEC-SEO addendum: numbers and colour bands for a finished rank grid run. Pure functions.

export type PointStatus = 'ranked' | 'not_found' | 'incomplete';
export type RankPoint = { rank: number | null; status: PointStatus };

export type RankGridStats = {
  total: number;
  /** Points with a complete check: found, or not found inside the checked depth. */
  checked: number;
  found: number;
  notFound: number;
  incomplete: number;
  /** Mean rank of the points where the business was found. Null when it was found nowhere. */
  averageRank: number | null;
  /** Share (0 to 100) of checked points where the business is in the top 3 and the top 10. */
  top3Percent: number;
  top10Percent: number;
};

export function computeRankGridStats(points: RankPoint[]): RankGridStats {
  const found = points.filter((p) => p.status === 'ranked' && p.rank !== null);
  const notFound = points.filter((p) => p.status === 'not_found').length;
  const incomplete = points.filter((p) => p.status === 'incomplete').length;
  const checked = found.length + notFound;
  const pct = (n: number) => (checked === 0 ? 0 : Math.round((n / checked) * 1000) / 10);
  const sum = found.reduce((a, p) => a + (p.rank ?? 0), 0);
  return {
    total: points.length,
    checked,
    found: found.length,
    notFound,
    incomplete,
    averageRank: found.length ? Math.round((sum / found.length) * 10) / 10 : null,
    top3Percent: pct(found.filter((p) => (p.rank ?? 99) <= 3).length),
    top10Percent: pct(found.filter((p) => (p.rank ?? 99) <= 10).length)
  };
}

export type RankBand = 'top3' | 'top10' | 'beyond' | 'none' | 'unknown';

export function rankBand(p: RankPoint): RankBand {
  if (p.status === 'incomplete') return 'unknown';
  if (p.status === 'not_found' || p.rank === null) return 'none';
  if (p.rank <= 3) return 'top3';
  if (p.rank <= 10) return 'top10';
  return 'beyond';
}

/** One legend row per band. Colours are paired with a text label and the rank number, never colour alone. */
export const RANK_BANDS: Record<RankBand, { label: string; fill: string; ink: string }> = {
  top3: { label: 'Top 3', fill: '#1F7A4D', ink: '#FFFFFF' },
  top10: { label: '4 to 10', fill: '#E3B341', ink: '#2B1F00' },
  beyond: { label: '11 and below', fill: '#D9662A', ink: '#FFFFFF' },
  none: { label: 'Not found', fill: '#B3261E', ink: '#FFFFFF' },
  unknown: { label: 'Not checked', fill: '#C9C4BF', ink: '#2B2522' }
};
