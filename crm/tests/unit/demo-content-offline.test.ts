import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildBrief } from '@/server/demo-generator/brief';
import { fallbackBrand } from '@/server/demo-generator/brand-pull';
import {
  DEMO_BANNER,
  ESTIMATE_DISCLAIMER,
  ESTIMATE_NOT_CONFIRMED,
  PROBLEM_IDS,
  PROBLEMS,
  type ProblemId
} from '@/server/demo-generator/constants';
import { parseCsv } from '@/server/demo-generator/csv';
import {
  buildCustomValues,
  customValuesSchema,
  slugify,
  type CustomValues
} from '@/server/demo-generator/custom-values';
import { buildEstimate, labeledMoney } from '@/server/demo-generator/estimate';
import { buildDemoOutputs, checkOutputs } from '@/server/demo-generator/outputs';
import {
  cardsFromRankingCsv,
  manualCard,
  planBatch,
  type ProblemCard
} from '@/server/demo-generator/problem-card';

// Offline guard: any real network attempt fails the test. Everything below uses synthetic data only.
const blocked = (what: string) => () => {
  throw new Error(`NETWORK BLOCKED in offline test: ${what}`);
};
const restores: (() => void)[] = [];
beforeAll(() => {
  vi.stubGlobal('fetch', blocked('fetch'));
  for (const [obj, key, label] of [
    [http, 'request', 'http.request'],
    [http, 'get', 'http.get'],
    [https, 'request', 'https.request'],
    [https, 'get', 'https.get'],
    [net, 'connect', 'net.connect'],
    [net, 'createConnection', 'net.createConnection']
  ] as const) {
    const spy = (
      vi.spyOn as (
        o: object,
        k: string
      ) => { mockImplementation: (f: () => void) => { mockRestore: () => void } }
    )(obj, key).mockImplementation(blocked(label));
    restores.push(() => spy.mockRestore());
  }
});
afterAll(() => {
  restores.forEach((r) => r());
  vi.unstubAllGlobals();
});

const CSV = [
  'rank,name,website,metro,city,state,main_problem,second_problem,main_evidence,evidence_links',
  '1,Example Roofing,https://example-roofing.test,dfw,Plano,TX,P1,P2,Slow reply on web form,https://example.test/a|https://example.test/b',
  '2,Broken Row Co,https://broken.test,dfw,Plano,TX,NOT_A_PROBLEM,,,'
].join('\n');

function valuesFor(card: ProblemCard, audit: CustomValues['audit'] = {}): CustomValues {
  return buildCustomValues({
    slug: slugify(card.name),
    businessName: card.name,
    website: card.website,
    metro: card.metro,
    brand: fallbackBrand(card.name, card.website, 'offline test: no site read'),
    card,
    audit,
    isSample: true,
    today: '2026-01-01'
  });
}

describe('offline guard', () => {
  it('fails on any unmocked network call', async () => {
    await expect(Promise.resolve().then(() => fetch('https://example.test'))).rejects.toThrow(
      /NETWORK BLOCKED/
    );
    expect(() => https.request('https://example.test')).toThrow(/NETWORK BLOCKED/);
    expect(() => net.connect(80, 'example.test')).toThrow(/NETWORK BLOCKED/);
  });
});

describe('csv.ts', () => {
  it('parses quotes, doubled quotes, CRLF, BOM and drops blank lines', () => {
    const rows = parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n\r\n1,2\r\n');
    expect(rows).toEqual([
      { a: 'x, y', b: 'say "hi"' },
      { a: '1', b: '2' }
    ]);
  });
  it('fills missing trailing cells with empty strings and returns [] for empty input', () => {
    expect(parseCsv('a,b,c\n1')).toEqual([{ a: '1', b: '', c: '' }]);
    expect(parseCsv('')).toEqual([]);
  });
});

describe('synthetic CSV: one valid Example Roofing row and one malformed row', () => {
  const cards = cardsFromRankingCsv(CSV);
  const plan = planBatch(cards, 1);

  it('produces one brief and one reported error', () => {
    expect(cards).toHaveLength(2);
    expect(plan.toQueue).toHaveLength(1);
    expect(plan.skipped).toHaveLength(1);
    expect(plan.skipped[0].card.name).toBe('Broken Row Co');
    expect(plan.skipped[0].reason).toMatch(/no provable main problem/);

    const card = plan.toQueue[0];
    expect(card.name).toBe('Example Roofing');
    const brief = buildBrief({
      card,
      values: valuesFor(card),
      slug: 'example-roofing'
    });
    expect(brief).toContain('# Build brief: Example Roofing (example-roofing)');
    expect(brief).toContain('P1: ');
    expect(brief).toContain('Source: https://example.test/a');
  });
});

describe('brief.ts', () => {
  it('has a spec for every problem and builds only the main module', () => {
    for (const p of PROBLEM_IDS) {
      const card: ProblemCard = {
        ...manualCard({
          name: 'Example Roofing',
          website: 'https://example-roofing.test',
          metro: 'dfw',
          mainProblem: p
        }),
        secondProblem: p === 'P1' ? 'P2' : 'P1'
      };
      const brief = buildBrief({ card, values: valuesFor(card), slug: 'x' });
      expect(brief).toContain(`- ${p}: ${PROBLEMS[p].name}`);
      expect(brief).toContain('Do NOT build a module for it.');
      expect(brief).toContain(DEMO_BANNER);
      expect(brief).toContain(ESTIMATE_DISCLAIMER);
      expect(brief).toContain('Nothing can send, call or message.');
    }
  });
  it('falls back for missing brand data (text logo, phone not found, no invented evidence)', () => {
    const card = manualCard({
      name: 'Example Roofing',
      website: 'https://example-roofing.test',
      metro: 'dfw',
      mainProblem: 'P5'
    });
    const brief = buildBrief({ card, values: valuesFor(card), slug: 'x' });
    expect(brief).toContain('use a text logo');
    expect(brief).toContain('Phone: not found');
    expect(brief).toContain('Owner first name: not given');
    expect(brief).toContain('none recorded');
    expect(brief).toContain('- None recorded.');
    expect(brief).not.toMatch(/testimonial/i);
  });
  it('says "not confirmed" when the estimate input is missing', () => {
    const card = manualCard({
      name: 'Example Roofing',
      website: 'https://example-roofing.test',
      metro: 'dfw',
      mainProblem: 'P1'
    });
    expect(buildBrief({ card, values: valuesFor(card), slug: 'x' })).toContain('not confirmed');
  });
});

describe('custom-values.ts', () => {
  const card = manualCard({
    name: 'Example & Roofing',
    website: 'https://example-roofing.test',
    metro: 'dfw',
    mainProblem: 'P1'
  });
  it('uses Kynetic fallback colors and empty facts when the brand is unreadable', () => {
    const v = valuesFor(card);
    expect(v.business.colors.primary).toBe('#d9662a');
    expect(v.business.colors.dark).toBe('#281f1c');
    expect(v.business.logo_url).toBeNull();
    expect(v.business.logo_fallback_text).toBe('Example & Roofing');
    expect(v.business.rating).toBeNull();
    expect(v.business.review_count).toBeNull();
    expect(v.business.project_photos).toEqual([]);
    expect(v.competitor.ads).toEqual([]);
    expect(v.competitor.anonymize_in_public).toBe(true);
    expect(v.meta.is_sample).toBe(true);
  });
  it('takes only the first word of the owner name and does not invent one', () => {
    expect(valuesFor(card).business.owner_first_name).toBe('');
    const v = buildCustomValues({
      slug: 's',
      businessName: 'X',
      website: '',
      metro: 'dfw',
      card,
      brand: fallbackBrand('X', '', 'n/a'),
      ownerFirstName: '  Pat   Example '
    });
    expect(v.business.owner_first_name).toBe('Pat');
  });
  it('rejects bad colors and non-positive audit numbers', () => {
    const v = valuesFor(card);
    expect(
      customValuesSchema.safeParse({
        ...v,
        business: {
          ...v.business,
          colors: { ...v.business.colors, primary: 'orange' }
        }
      }).success
    ).toBe(false);
    expect(customValuesSchema.safeParse({ ...v, audit: { averageJob: -5 } }).success).toBe(false);
    expect(customValuesSchema.safeParse({ ...v, audit: { closeRatePercent: 150 } }).success).toBe(
      false
    );
  });
  it('slugifies safely', () => {
    expect(slugify('Example & Roofing, LLC!')).toBe('example-and-roofing-llc');
    expect(slugify('***')).toBe('demo');
  });
});

describe('estimate.ts', () => {
  it('returns "not confirmed" with no figure when audit input is missing', () => {
    for (const p of ['P1', 'P2', 'P3', 'P4', 'P12'] as ProblemId[]) {
      const e = buildEstimate(p, {});
      expect(e.status).toBe('not_confirmed');
      expect(e.label).toBe(ESTIMATE_NOT_CONFIRMED);
      expect(e.headline).toBeNull();
      expect(e.low).toBeNull();
      expect(e.assumptions.length).toBeGreaterThan(0);
    }
  });
  it('never gives a dollar figure for non-dollar problems, even with full audit data', () => {
    const full = {
      leadsPerMonth: 40,
      callsPerMonth: 100,
      quotesPerMonth: 20,
      pastCustomerCount: 500,
      missedEstimateVisitsPerMonth: 5,
      averageJob: 20000,
      closeRatePercent: 25
    };
    for (const p of ['P5', 'P6', 'P7', 'P8', 'P9', 'P10', 'P11', 'P13', 'P14'] as ProblemId[]) {
      const e = buildEstimate(p, full);
      expect(e.status).toBe('not_confirmed');
      expect(e.headline).toBeNull();
    }
  });
  it('keeps the exact disclaimer on every problem, estimated or not', () => {
    for (const p of PROBLEM_IDS) {
      expect(
        buildEstimate(p, {
          leadsPerMonth: 10,
          callsPerMonth: 10,
          quotesPerMonth: 10,
          pastCustomerCount: 10,
          missedEstimateVisitsPerMonth: 2
        }).disclaimer
      ).toBe(ESTIMATE_DISCLAIMER);
      expect(buildEstimate(p).disclaimer).toBe(ESTIMATE_DISCLAIMER);
    }
  });
  it('computes P1 from audit numbers with sourced inputs and a labeled benchmark fallback', () => {
    const e = buildEstimate('P1', {
      leadsPerMonth: 100,
      averageJob: 10000,
      closeRatePercent: 20
    });
    // 100 x 23% x 20% x $10,000 = $46,000
    expect(e.status).toBe('estimated');
    expect(e.label).toBe('Estimate');
    expect(e.low).toBe(46000);
    expect(e.high).toBe(46000);
    expect(e.inputs.every((i) => i.source.length > 0)).toBe(true);
    const bench = buildEstimate('P1', { leadsPerMonth: 100 });
    expect(bench.low).toBe(92000);
    expect(bench.high).toBe(138000);
    expect(bench.inputs.filter((i) => i.kind === 'benchmark').length).toBeGreaterThanOrEqual(2);
    expect(bench.assumptions.join(' ')).toMatch(/benchmark|median/i);
  });
  it('labels money as estimate or sample', () => {
    expect(labeledMoney(1234, 'Sample')).toBe('$1,234 (sample)');
    expect(labeledMoney(1234, 'Estimate')).toBe('$1,234 (estimate)');
  });
});

describe('outputs.ts', () => {
  function build(
    problem: ProblemId,
    audit: CustomValues['audit'] = {},
    second: ProblemId | null = 'P2'
  ) {
    const card: ProblemCard = {
      ...manualCard({
        name: 'Example Roofing',
        website: 'https://example-roofing.test',
        metro: 'dfw',
        mainProblem: problem
      }),
      secondProblem: second
    };
    const values = valuesFor(card, audit);
    return buildDemoOutputs({ card, values, slug: 'example-roofing' });
  }

  it('every problem passes the guardrail check with and without audit data', () => {
    const audit = {
      leadsPerMonth: 40,
      callsPerMonth: 100,
      quotesPerMonth: 20,
      pastCustomerCount: 500,
      missedEstimateVisitsPerMonth: 4,
      averageJob: 18000
    };
    for (const p of PROBLEM_IDS) {
      expect(checkOutputs(build(p)), `${p} no audit`).toEqual([]);
      expect(checkOutputs(build(p, audit)), `${p} audit`).toEqual([]);
    }
  });
  it('keeps the estimate disclaimer on generated outputs', () => {
    for (const p of PROBLEM_IDS)
      expect(
        build(p, {
          leadsPerMonth: 30,
          callsPerMonth: 30,
          quotesPerMonth: 30,
          pastCustomerCount: 30,
          missedEstimateVisitsPerMonth: 3
        }).estimate.disclaimer
      ).toBe(ESTIMATE_DISCLAIMER);
  });
  it('does not fabricate reviews: P6 with no review text shows only PLACEHOLDER cards', () => {
    const o = build('P6');
    expect(o.module.layout).toBe('reviews');
    if (o.module.layout !== 'reviews') return;
    expect(o.module.reviews.length).toBeGreaterThan(0);
    for (const r of o.module.reviews) {
      expect(r.placeholder).toBe(true);
      expect(r.text).toMatch(/^PLACEHOLDER/);
    }
    expect(o.placeholders.join(' ')).toMatch(/PLACEHOLDER/);
  });
  it('does not fabricate ratings, review counts or dollar results when facts are missing', () => {
    const o = build('P5');
    const text = JSON.stringify(o);
    expect(text).not.toMatch(/\d+ Google reviews/);
    expect(o.estimate.status).toBe('not_confirmed');
    expect(o.estimate.headline).toBeNull();
    expect(o.placeholders).toContain('Review link: PLACEHOLDER');
    expect(checkOutputs(o)).toEqual([]);
  });
  it('marks the missing screenshot as PLACEHOLDER for P8', () => {
    const o = build('P8');
    expect(o.placeholders.join(' ')).toMatch(/screenshot: PLACEHOLDER/);
  });
  it('flags the markers checkOutputs is supposed to catch', () => {
    const o = build('P1', { leadsPerMonth: 40 });
    expect(
      checkOutputs({
        ...o,
        estimate: { ...o.estimate, disclaimer: 'Guaranteed!' }
      })
    ).toContain('The estimate disclaimer line is not exact.');
    expect(checkOutputs({ ...o, estimate: { ...o.estimate, label: 'Result' } })).toContain(
      'The estimate is not labeled.'
    );
    const nc = build('P5');
    expect(checkOutputs({ ...nc, estimate: { ...nc.estimate, headline: '$5,000' } })).toContain(
      'An unconfirmed estimate has a figure.'
    );
    expect(checkOutputs({ ...o, secondProblemLine: 'Maya will call you' }).join(' ')).toMatch(
      /named assistant/
    );
    expect(checkOutputs({ ...o, loomScript: 'We guarantee results.' })).toContain(
      'The script promises a result.'
    );
    expect(checkOutputs({ ...o, moduleTitle: 'You will earn $9,000' }).join(' ')).toMatch(
      /dollar figure appears outside/
    );
  });
});
