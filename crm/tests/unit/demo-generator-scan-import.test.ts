import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  cardsFromRankingCsv,
  cardsFromScanJson,
  batchOf,
  planBatch,
  exclusionReason,
  leadSkipReason
} from '@/server/demo-generator/problem-card';
import { parseCsv } from '@/server/demo-generator/csv';

const json = JSON.parse(readFileSync('tests/fixtures/demo-generator/scan-sample.json', 'utf8'));
const csv = readFileSync('tests/fixtures/demo-generator/ranking-sample.csv', 'utf8');

describe('problem-scan JSON import', () => {
  const cards = cardsFromScanJson(json);
  it('builds one problem card per ranked business with evidence, strength and links', () => {
    expect(cards).toHaveLength(8);
    const alpha = cards[0];
    expect(alpha).toMatchObject({
      name: 'Alpha Remodeling',
      mainProblem: 'P8',
      secondProblem: 'P1',
      mainStrength: 'Strong',
      rank: 1,
      batch: 1,
      state: 'TX'
    });
    expect(alpha.mainEvidenceItems[0].url).toContain('example.test');
    expect(alpha.evidenceLinks).toHaveLength(2);
    expect(alpha.unknownProblems).toEqual(['P9', 'P10']);
    expect(alpha.facts).toMatchObject({ reviewCount: 120, rating: 4.7, pagespeedMobile: 41 });
    expect(alpha.skipReason).toBeNull();
  });
  it('skips a business whose main problem has only Weak evidence', () => {
    const charlie = cards.find((c) => c.name === 'Charlie Baths')!;
    expect(charlie.mainStrength).toBe('Weak');
    expect(charlie.skipReason).toMatch(/Not enough data.*Weak/);
  });
  it('rejects Florida and Oklahoma businesses', () => {
    expect(cards.find((c) => c.name === 'Delta Builders')!.skipReason).toMatch(/FL/);
    expect(cards.find((c) => c.name === 'Golf Roofing Co')!.skipReason).toMatch(/OK/);
    expect(exclusionReason({ name: 'X', address: '1 Main St, Tulsa, OK 74103' })).toMatch(
      /FL or OK/
    );
    expect(exclusionReason({ name: 'AM-1 Roofing' })).toMatch(/AM-1/);
  });
});

describe('ranking CSV import', () => {
  const cards = cardsFromRankingCsv(csv);
  it('parses quoted CSV fields', () => {
    expect(parseCsv('a,b\n"x, y",2\n"he said ""hi""",3\n')).toEqual([
      { a: 'x, y', b: '2' },
      { a: 'he said "hi"', b: '3' }
    ]);
  });
  it('builds cards with unknown strength, and treats a hint-only main problem as not enough data', () => {
    expect(cards).toHaveLength(8);
    expect(cards[0]).toMatchObject({
      name: 'Alpha Remodeling',
      mainProblem: 'P8',
      mainStrength: 'Unknown',
      source: 'ranking_csv'
    });
    expect(cards.find((c) => c.name === 'Charlie Baths')!.skipReason).toMatch(/only a hint/);
    expect(
      leadSkipReason({
        name: 'Z',
        mainProblem: 'P3',
        mainStrength: 'Unknown',
        mainEvidence: 'a clear signal'
      })
    ).toBeNull();
  });
});

describe('batches of 5', () => {
  const cards = cardsFromScanJson(json);
  it('batch 1 is ranks 1 to 5 and batch 2 is ranks 6 to 10', () => {
    expect(batchOf(cards, 1).map((c) => c.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(batchOf(cards, 2).map((c) => c.rank)).toEqual([6, 7, 8]);
    expect(batchOf(cards, 3)).toEqual([]);
  });
  it('plans a batch: queues the buildable ones and reports each skip with its reason, without backfilling', () => {
    const plan = planBatch(cards, 1);
    expect(plan.toQueue.map((c) => c.name)).toEqual([
      'Alpha Remodeling',
      'Bravo Kitchens',
      'Echo Renovations'
    ]);
    expect(plan.skipped.map((s) => s.card.name)).toEqual(['Charlie Baths', 'Delta Builders']);
    expect(plan.skipped.every((s) => s.reason.length > 10)).toBe(true);
    const two = planBatch(cards, 2);
    expect(two.toQueue.map((c) => c.name)).toEqual(['Foxtrot Homes', 'Hotel Design Build']);
    expect(two.skipped.map((s) => s.card.name)).toEqual(['Golf Roofing Co']);
  });
});
