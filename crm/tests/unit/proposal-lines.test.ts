import { describe, it, expect } from 'vitest';
import {
  buildProposalLines,
  paymentSchedule,
  ESTIMATE_LINE,
  FIRST_HALF_LINE
} from '@/server/proposals/lines';
import { pricingLines, renderProposalPdf } from '@/server/proposals/pdf';

const priced = [
  { key: 'speed_to_lead', setupCents: 300000, monthlyCents: 60000 },
  { key: 'quote_followup', setupCents: 200000, monthlyCents: 40000 }
];
const names = { speed_to_lead: 'Speed to lead', quote_followup: 'Quote follow-up' };

describe('SPEC-PR-13 proposal lines', () => {
  it('SPEC-PR-13-A1 lines sum to totals', () => {
    const r = buildProposalLines({ priced, names, overrides: [] });
    expect(r.lines).toHaveLength(2);
    expect(r.totals).toEqual({ setupCents: 500000, monthlyCents: 100000 });
    expect(r.lines.every((l) => l.source === 'formula')).toBe(true);
  });

  it('SPEC-PR-13-A2 schedule is 50/50 and the first half is non-refundable', () => {
    expect(paymentSchedule(500000)).toEqual([
      { label: 'At signing', cents: 250000, refundable: false },
      { label: 'At go-live', cents: 250000, refundable: true }
    ]);
    const odd = paymentSchedule(100001);
    expect(odd[0]!.cents + odd[1]!.cents).toBe(100001);
    expect(odd[1]!.cents).toBe(50001);
  });

  it('SPEC-PR-13-A3 override replaces the price and is marked; bad input is refused', () => {
    const r = buildProposalLines({
      priced,
      names,
      overrides: [{ key: 'speed_to_lead', setupCents: 250000, reason: 'Pilot discount' }]
    });
    const l = r.lines[0]!;
    expect(l).toMatchObject({
      source: 'override',
      setupCents: 250000,
      monthlyCents: 60000,
      formulaSetupCents: 300000
    });
    expect(r.totals.setupCents).toBe(450000);
    expect(r.overridden).toHaveLength(1);
    expect(() =>
      buildProposalLines({
        priced,
        names,
        overrides: [{ key: 'nope', setupCents: 1, reason: 'x y z' }]
      })
    ).toThrow();
    expect(() =>
      buildProposalLines({
        priced,
        names,
        overrides: [{ key: 'speed_to_lead', setupCents: 1, reason: '' }]
      })
    ).toThrow();
  });

  it('SPEC-PR-13-A4 the PDF text has the estimate line and the non-refundable wording', async () => {
    const lines = pricingLines({
      setupCents: 500000,
      monthlyCents: 100000,
      installments: [250000, 250000],
      showEstimateLine: true,
      firstHalfNonRefundable: true
    });
    expect(lines).toContain(ESTIMATE_LINE);
    expect(lines).toContain(FIRST_HALF_LINE);
    const pdf = await renderProposalPdf({
      title: 't',
      dealTitle: 'd',
      problem: '',
      solution: '',
      roadmap: '',
      roi: '',
      pricing: {
        setupCents: 500000,
        monthlyCents: 100000,
        installments: [250000, 250000],
        showEstimateLine: true,
        firstHalfNonRefundable: true
      }
    });
    const raw = Buffer.from(pdf).toString('latin1');
    const text = [...raw.matchAll(/<([0-9a-fA-F]+)>/g)]
      .map((m) => Buffer.from(m[1]!, 'hex').toString('latin1'))
      .join('')
      .replace(/\s/g, '');
    expect(text).toContain('non-refundable');
    expect(text).toContain('Notaguarantee');
  });
});
