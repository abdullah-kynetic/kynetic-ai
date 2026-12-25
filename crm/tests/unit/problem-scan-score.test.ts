import { describe, expect, it } from 'vitest';
import { NO_PROVABLE, PROBLEM_IDS, type ProblemId } from '@/server/problem-scan/catalog';
import {
  batchOf,
  fitGateReasons,
  fitScore,
  hardExclusion,
  mainAndSecond,
  problemScores,
  rankMetro,
  type ScoredBusiness
} from '@/server/problem-scan/score';
import { normalize, sizeScore } from '@/server/problem-scan/size';
import type { Finding, Findings, ScanInput, Strength } from '@/server/problem-scan/types';

const none: Finding = { found: 'no', severity: 0, strength: 'None', evidence: [], reason: '' };
const yes = (severity: 1 | 2 | 3, strength: Strength): Finding => ({
  found: 'yes',
  severity,
  strength,
  evidence: [{ url: 'https://e.test', date: '2026-12-25', note: 'n' }],
  reason: 'r'
});
const findings = (over: Partial<Record<ProblemId, Finding>>): Findings =>
  Object.fromEntries(PROBLEM_IDS.map((id) => [id, over[id] ?? none])) as Findings;

describe('problem score = severity x evidence weight x fix value', () => {
  it('uses Strong 1.0, Medium 0.6, Weak 0.3 and the fix values', () => {
    const s = problemScores(
      findings({
        P1: yes(3, 'Medium'),
        P8: yes(3, 'Strong'),
        P11: yes(1, 'Weak'),
        P6: yes(2, 'Strong')
      })
    );
    expect(s.P1).toBe(5.4); // 3 x 0.6 x 3
    expect(s.P8).toBe(6); // 3 x 1.0 x 2
    expect(s.P11).toBe(0.3); // 1 x 0.3 x 1
    expect(s.P6).toBe(2); // 2 x 1.0 x 1
    expect(s.P2).toBeUndefined();
  });
});

describe('main and second problem', () => {
  it('a Weak finding can never be the main problem, even with the top score', () => {
    const ms = mainAndSecond(findings({ P1: yes(3, 'Weak'), P11: yes(1, 'Medium') }));
    expect(problemScores(findings({ P1: yes(3, 'Weak') })).P1).toBe(2.7);
    expect(ms.main).toBe('P11');
    expect(ms.second).toBe('P1');
    expect(ms.secondInLoom).toBe(false); // a Weak second problem is never mentioned in the Loom
  });
  it('only Weak findings: no provable problem, not demo eligible, score 0', () => {
    const ms = mainAndSecond(findings({ P1: yes(3, 'Weak'), P2: yes(2, 'Weak') }));
    expect(ms.main).toBeNull();
    expect(ms.second).toBeNull();
    expect(ms.demoEligible).toBe(false);
    expect(ms.businessScore).toBe(0);
  });
  it('business score = main + 0.25 x second; a Medium second may be in the Loom', () => {
    const ms = mainAndSecond(findings({ P8: yes(3, 'Strong'), P3: yes(2, 'Medium') }));
    expect(ms.main).toBe('P8'); // 6.0 vs 3.6
    expect(ms.second).toBe('P3');
    expect(ms.businessScore).toBe(Number((6 + 0.25 * 3.6).toFixed(3)));
    expect(ms.secondInLoom).toBe(true);
  });
  it('ties go to the higher fix value, then the stronger evidence', () => {
    // P5 (fix value 2) Strong severity 3 = 6, and P2 (fix value 3) Strong severity 2 = 6: P2 wins the tie.
    const ms = mainAndSecond(findings({ P5: yes(3, 'Strong'), P2: yes(2, 'Strong') }));
    expect(ms.main).toBe('P2');
  });
});

describe('size score', () => {
  it('normalizes: reviews on a log scale (600 = 1), others linear with caps', () => {
    expect(normalize('review_count', 600)).toBeCloseTo(1, 5);
    expect(normalize('review_count', 6000)).toBe(1);
    expect(normalize('active_meta_ads', 5)).toBe(0.5);
    expect(normalize('years_in_business', 25)).toBe(1);
    expect(normalize('linkedin_staff', 10)).toBe(0.5);
    expect(normalize('locations', 2)).toBe(0.5);
    expect(normalize('permits', 25)).toBe(0.5);
    expect(normalize('permits', null)).toBeNull();
  });
  it('missing signals are left out of the mean, not counted as zero', () => {
    const r = sizeScore({ years_in_business: 25, review_count: null, locations: 2 });
    expect(r.score).toBe(0.75);
    expect(r.used).toEqual(['locations', 'years_in_business']);
    expect(sizeScore({}).score).toBe(0);
  });
});

const biz = (
  id: string,
  f: Partial<Record<ProblemId, Finding>>,
  size: number,
  over: Partial<ScoredBusiness> = {}
): ScoredBusiness => ({
  id,
  name: id,
  fitPassed: true,
  fitScore: 50,
  findings: findings(f),
  sizeSignals: { years_in_business: size * 25 },
  ...over
});

describe('metro ranking', () => {
  it('rank = size x clarity, batches of 5, unprovable and gate failures stay unranked', () => {
    const entries: ScoredBusiness[] = [
      biz('a', { P8: yes(3, 'Strong') }, 1),
      biz('b', { P8: yes(3, 'Strong') }, 0.5),
      biz('c', { P1: yes(3, 'Medium') }, 1),
      biz('weak', { P1: yes(3, 'Weak') }, 1),
      biz('gate', { P8: yes(3, 'Strong') }, 1, { fitPassed: false })
    ];
    const r = rankMetro(entries);
    expect(r.map((x) => x.id).slice(0, 3)).toEqual(['a', 'c', 'b']);
    expect(r[0]).toMatchObject({ rank: 1, batch: 1, clarity: 1, metroRankScore: 1 });
    expect(r[1].clarity).toBeCloseTo(0.9, 3); // 5.4 / 6
    const weak = r.find((x) => x.id === 'weak')!;
    expect(weak).toMatchObject({ rank: null, batch: null, mainProblem: NO_PROVABLE });
    expect(r.find((x) => x.id === 'gate')!.rank).toBeNull();
  });
  it('batch = ceil(rank / 5); 30 ranked businesses give six batches', () => {
    expect([1, 5, 6, 10, 11, 30].map((n) => batchOf(n))).toEqual([1, 1, 2, 2, 3, 6]);
    const many = Array.from({ length: 32 }, (_, i) =>
      biz(`b${i}`, { P8: yes(3, 'Strong') }, 1 - i / 100)
    );
    const r = rankMetro(many);
    expect(r.filter((x) => x.rank !== null)).toHaveLength(32);
    expect(r.filter((x) => x.rank !== null && x.rank <= 5).every((x) => x.batch === 1)).toBe(true);
    expect(r.find((x) => x.rank === 6)!.batch).toBe(2);
  });
  it('only the top 60 by fit score are kept for the scan', () => {
    const many = Array.from({ length: 65 }, (_, i) =>
      biz(`b${i}`, { P8: yes(3, 'Strong') }, 0.5, { fitScore: i })
    );
    const r = rankMetro(many);
    expect(r.filter((x) => x.rank !== null)).toHaveLength(60);
    expect(r.find((x) => x.id === 'b0')!.rank).toBeNull();
  });
});

const lead = (over: Partial<ScanInput> = {}): ScanInput => ({
  name: 'Lone Star Kitchens',
  website: 'https://lonestar.test',
  metro: 'dfw',
  city: 'Plano',
  state: 'TX',
  category: 'Kitchen remodeler',
  rating: 4.8,
  reviewCount: 120,
  phoneLineType: 'mobile',
  ...over
});

describe('fit gate', () => {
  it('passes a local remodeler and scores it on the Stage A rubric', () => {
    expect(fitGateReasons(lead(), 'dfw')).toEqual([]);
    expect(fitScore(lead())).toBe(20 + 20 + 15 + 15 + 20); // reviews, category, rating, mobile, affluent city
  });
  it('rejects FL, OK, AM-1 Roofing, chains, no website, low reviews and low rating', () => {
    expect(hardExclusion(lead({ state: 'FL' }))).toMatch(/FL/);
    expect(hardExclusion(lead({ state: 'OK' }))).toMatch(/OK/);
    expect(hardExclusion(lead({ address: '1 Main St, Tulsa, OK 74103' }))).toMatch(/FL or OK/);
    expect(hardExclusion(lead({ name: 'AM-1 Roofing' }))).toMatch(/AM-1/);
    const why = fitGateReasons(
      lead({ name: 'Statewide Bath Fitter', website: '', reviewCount: 9, rating: 4.0 }),
      'dfw'
    );
    expect(why).toEqual(
      expect.arrayContaining([
        'chain or franchise name',
        'no website',
        'review_count < 15',
        'rating < 4.2'
      ])
    );
    expect(fitGateReasons(lead({ metro: 'atlanta' }), 'dfw')).toContain('metro mismatch');
  });
});
