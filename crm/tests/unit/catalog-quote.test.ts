import { describe, it, expect } from 'vitest';
import { composeCatalogQuote } from '@/server/proposals/catalog-quote';
import { ESTIMATE_LINE, FIRST_HALF_LINE } from '@/server/proposals/lines';

const picked = [
  {
    key: 'quote_follow_up',
    name: 'Quote follow-up',
    needsConsent: false,
    status: 'approved' as const
  },
  {
    key: 'reactivation',
    name: 'Reactivation',
    needsConsent: true,
    status: 'approved' as const
  },
  {
    key: 'full_seo',
    name: 'Full SEO',
    needsConsent: false,
    status: 'draft' as const
  }
];
const formula = [
  { key: 'quote_follow_up', setupCents: 200000, monthlyCents: 40000 },
  { key: 'reactivation', setupCents: 150000, monthlyCents: 30000 },
  { key: 'full_seo', setupCents: 250000, monthlyCents: 100000 }
];
const base = {
  picked,
  formula,
  overrides: [],
  founderPercent: null,
  term: 'minimum' as const,
  termDiscount6Percent: 10,
  termDiscount12Percent: 15,
  consentOnFile: true
};

describe('SPEC-PR-05 catalog in the proposal screen', () => {
  it('SPEC-PR-05-A1 lines sum to subtotals; founder then term effects follow S1-15', () => {
    const plain = composeCatalogQuote(base);
    expect(plain.subtotal).toEqual({
      setupCents: 600000,
      monthlyCents: 170000
    });
    expect(plain.final).toMatchObject({
      setupCents: 600000,
      monthlyCents: 170000
    });
    const both = composeCatalogQuote({
      ...base,
      founderPercent: 30,
      term: '12'
    });
    expect(both.final.setupCents).toBe(420000);
    expect(both.final.monthlyBeforeTermCents).toBe(119000);
    expect(both.final.monthlyCents).toBe(101150);
    expect(both.lines.map((l) => l.draft)).toEqual([false, false, true]);
  });

  it('SPEC-PR-05-A2 a hand override replaces the line, is marked and needs a reason', () => {
    const q = composeCatalogQuote({
      ...base,
      overrides: [{ key: 'full_seo', monthlyCents: 80000, reason: 'Pilot month' }]
    });
    const seo = q.lines.find((l) => l.key === 'full_seo')!;
    expect(seo).toMatchObject({
      source: 'override',
      monthlyCents: 80000,
      formulaMonthlyCents: 100000
    });
    expect(q.subtotal.monthlyCents).toBe(150000);
    expect(() =>
      composeCatalogQuote({
        ...base,
        overrides: [{ key: 'full_seo', monthlyCents: 1, reason: '' }]
      })
    ).toThrow(/reason/);
  });

  it('SPEC-PR-05-A3 the schedule splits the final setup 50/50 and says the first half is non-refundable', () => {
    const q = composeCatalogQuote({ ...base, founderPercent: 30 });
    expect(q.schedule.map((s) => s.cents)).toEqual([210000, 210000]);
    expect(q.schedule[0]!.refundable).toBe(false);
    expect(q.firstHalfLine).toBe(FIRST_HALF_LINE);
  });

  it('SPEC-PR-05-A4 reactivation without consent raises the flag; the estimate line is present', () => {
    const flagged = composeCatalogQuote({ ...base, consentOnFile: false });
    expect(flagged.flags.map((f) => f.key)).toEqual(['reactivation']);
    expect(composeCatalogQuote(base).flags).toEqual([]);
    expect(flagged.estimateLine).toBe(ESTIMATE_LINE);
  });
});
