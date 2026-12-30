import net from 'node:net';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/server/errors';

// Offline guard: any real network use fails the test. The proposal code only ever talks to a faked tx.
const networkCalls: string[] = [];

type Recorded = { method: string; arg: unknown };
const h = vi.hoisted(() => ({
  results: [] as unknown[],
  recorded: [] as { method: string; arg: unknown }[],
  withPlatform: vi.fn(),
  withTenant: vi.fn(),
  requireModule: vi.fn(),
  audit: vi.fn()
}));

/** A drizzle-like chain: every builder call returns the chain; awaiting it yields the next queued result. */
function fakeTx() {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'from', 'innerJoin', 'where', 'limit', 'orderBy', 'for']) {
    chain[m] = (arg: unknown) => {
      h.recorded.push({ method: m, arg });
      return chain;
    };
  }
  chain.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
    Promise.resolve(h.results.shift()).then(res, rej);
  chain.execute = async () => [
    { tenant_id: 'tenant-synthetic', name: 'Synthetic agency', slug: 'agency', created: false }
  ];
  return chain;
}

vi.mock('@/server/tenancy', () => ({ withPlatform: h.withPlatform, withTenant: h.withTenant }));
vi.mock('@/server/modules', () => ({ requireModule: h.requireModule }));
vi.mock('@/server/audit', () => ({ audit: h.audit }));
vi.mock('@/server/db/client', () => ({
  getDb: () => {
    throw new Error('getDb must not be reached in an offline test');
  }
}));

import { exportAgencyProposal, getAgencyProposal } from '@/server/proposals';
import { PRICING_PLACEHOLDER, pricingLines, renderProposalPdf } from '@/server/proposals/pdf';

const dialect = new PgDialect();
const sqlOf = (arg: unknown) => dialect.sqlToQuery(arg as never).sql;
const ID = '11111111-1111-4111-8111-111111111111';
const DEAL = '22222222-2222-4222-8222-222222222222';
const admin = { id: '33333333-3333-4333-8333-333333333333', kyneticRole: 'admin' as const };
const unauthorized = { id: '44444444-4444-4444-8444-444444444444', kyneticRole: null } as never;
const opts = { db: {} as never };

const proposalRow = {
  id: ID,
  dealId: DEAL,
  title: 'Synthetic proposal',
  problem: 'Leads wait overnight.',
  solution: 'Alex calls new leads.',
  roadmap: 'Week 1 setup.',
  roi: 'More booked estimates.'
};
const pdfText = (bytes: Uint8Array) =>
  [
    ...Buffer.from(bytes)
      .toString('latin1')
      .matchAll(/<([0-9a-fA-F]+)>/g)
  ]
    .map((m) => Buffer.from(m[1]!, 'hex').toString('latin1'))
    .join('');

beforeEach(() => {
  networkCalls.length = 0;
  h.results = [];
  h.recorded = [];
  h.withPlatform.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
    fn(fakeTx())
  );
  h.withTenant.mockImplementation(async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
    fn(fakeTx())
  );
  h.requireModule.mockResolvedValue(undefined);
  h.audit.mockResolvedValue(undefined);
  const fail = (what: string) => () => {
    networkCalls.push(what);
    throw new Error(`unmocked network call: ${what}`);
  };
  vi.stubGlobal('fetch', fail('fetch'));
  vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(fail('net.connect') as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(networkCalls).toEqual([]);
});

describe('pricingLines', () => {
  it('shows setup, both installments and monthly for the synthetic $6,000 deal', () => {
    expect(
      pricingLines({ setupCents: 600000, monthlyCents: 180000, installments: [300000, 300000] })
    ).toEqual(['Setup: $6,000', 'Setup paid in 2 parts: $3,000, $3,000', 'Monthly: $1,800']);
  });
  it('uses the placeholder for null and undefined terms', () => {
    expect(pricingLines(null)).toEqual(['Pricing to be confirmed']);
    expect(pricingLines(undefined)).toEqual([PRICING_PLACEHOLDER]);
  });
  it.each([null, 0])('says "No monthly fee" when monthlyCents is %s', (monthlyCents) => {
    expect(pricingLines({ setupCents: 600000, monthlyCents, installments: [] })).toEqual([
      'Setup: $6,000',
      'No monthly fee'
    ]);
  });
  it('omits the installment line for zero or one installment', () => {
    expect(
      pricingLines({ setupCents: 100000, monthlyCents: 5000, installments: [100000] })
    ).toEqual(['Setup: $1,000', 'Monthly: $50']);
  });
  it('keeps cents when an amount is not whole dollars', () => {
    expect(pricingLines({ setupCents: 150050, monthlyCents: 9999, installments: [] })).toEqual([
      'Setup: $1,500.50',
      'Monthly: $99.99'
    ]);
  });
});

describe('renderProposalPdf pricing', () => {
  const base = {
    title: 'Growth plan',
    dealTitle: 'Synthetic remodeling',
    problem: 'p',
    solution: 's',
    roadmap: 'r',
    roi: 'o'
  };
  it('prints the saved amounts and not the placeholder', async () => {
    const bytes = await renderProposalPdf({
      ...base,
      pricing: { setupCents: 600000, monthlyCents: 180000, installments: [300000, 300000] }
    });
    expect(Buffer.from(bytes).toString('latin1').startsWith('%PDF-')).toBe(true);
    const text = pdfText(bytes);
    expect(text).toContain('Setup: $6,000');
    expect(text).toContain('$3,000, $3,000');
    expect(text).toContain('Monthly: $1,800');
    expect(text).not.toContain(PRICING_PLACEHOLDER);
  });
  it('prints "Pricing to be confirmed" with no saved terms (missing and null)', async () => {
    for (const pricing of [undefined, null]) {
      const text = pdfText(await renderProposalPdf({ ...base, pricing }));
      expect(text).toContain('Pricing to be confirmed');
      expect(text).not.toContain('Setup:');
    }
  });
  it('prints "No monthly fee" when the monthly fee is missing', async () => {
    const text = pdfText(
      await renderProposalPdf({
        ...base,
        pricing: { setupCents: 600000, monthlyCents: null, installments: [] }
      })
    );
    expect(text).toContain('No monthly fee');
    expect(text).not.toContain('Monthly: $');
  });
});

describe('proposal pricing retrieval (getAgencyProposal)', () => {
  it('returns pricing built from saved deal terms, dropping non-numeric installments', async () => {
    h.results = [
      [{ proposal: proposalRow, dealTitle: 'Synthetic deal' }],
      [
        {
          setupCents: 600000,
          monthlyCents: 180000,
          installments: [300000, '300000', null, 300000]
        }
      ]
    ];
    const data = await getAgencyProposal(admin, ID, opts);
    expect(data.pricing).toEqual({
      setupCents: 600000,
      monthlyCents: 180000,
      installments: [300000, 300000]
    });
    expect(pricingLines(data.pricing)).toEqual([
      'Setup: $6,000',
      'Setup paid in 2 parts: $3,000, $3,000',
      'Monthly: $1,800'
    ]);
  });
  it('returns pricing null when the deal has no saved terms', async () => {
    h.results = [[{ proposal: proposalRow, dealTitle: 'Synthetic deal' }], []];
    const data = await getAgencyProposal(admin, ID, opts);
    expect(data.pricing).toBeNull();
    expect(pricingLines(data.pricing)).toEqual([PRICING_PLACEHOLDER]);
  });
  it('keeps a null monthly fee as null', async () => {
    h.results = [
      [{ proposal: proposalRow, dealTitle: 'd' }],
      [{ setupCents: 50000, monthlyCents: null, installments: [] }]
    ];
    expect((await getAgencyProposal(admin, ID, opts)).pricing).toEqual({
      setupCents: 50000,
      monthlyCents: null,
      installments: []
    });
  });
  it('filters out soft-deleted deals in the query and answers NOT_FOUND for a deleted deal', async () => {
    h.results = [[]];
    await expect(getAgencyProposal(admin, ID, opts)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const wheres = h.recorded
      .filter((r: Recorded) => r.method === 'where')
      .map((r) => sqlOf(r.arg));
    expect(wheres[0]).toMatch(/"deals"\."deleted_at" is null/);
    // The terms query never ran for a deleted deal.
    expect(wheres).toHaveLength(1);
  });
  it('scopes the terms lookup to the proposal deal', async () => {
    h.results = [[{ proposal: proposalRow, dealTitle: 'd' }], []];
    await getAgencyProposal(admin, ID, opts);
    const wheres = h.recorded
      .filter((r: Recorded) => r.method === 'where')
      .map((r) => sqlOf(r.arg));
    expect(wheres[1]).toMatch(/"agency_deal_terms"\."deal_id" = \$1/);
  });
  it('rejects an unauthorized caller before any database or module access', async () => {
    await expect(getAgencyProposal(unauthorized, ID, opts)).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    expect(h.withPlatform).not.toHaveBeenCalled();
    expect(h.withTenant).not.toHaveBeenCalled();
    expect(h.requireModule).not.toHaveBeenCalled();
  });
  it('rejects a malformed proposal id', async () => {
    await expect(getAgencyProposal(admin, 'not-a-uuid', opts)).rejects.toBeInstanceOf(Error);
    expect(h.results).toEqual([]);
  });
});

describe('exportAgencyProposal', () => {
  it('renders the saved pricing into the PDF and audits only the byte count', async () => {
    h.results = [
      [{ proposal: proposalRow, dealTitle: 'Synthetic deal' }],
      [{ setupCents: 600000, monthlyCents: 180000, installments: [300000, 300000] }]
    ];
    const bytes = await exportAgencyProposal(admin, ID, opts);
    const text = pdfText(bytes);
    expect(text).toContain('Setup: $6,000');
    expect(text).toContain('Monthly: $1,800');
    expect(h.audit).toHaveBeenCalledTimes(1);
    expect(h.audit.mock.calls[0]![1]).toMatchObject({
      action: 'agency.proposal.export',
      after: { bytes: bytes.byteLength }
    });
  });
  it('exports the placeholder when no terms are saved', async () => {
    h.results = [[{ proposal: proposalRow, dealTitle: 'd' }], []];
    expect(pdfText(await exportAgencyProposal(admin, ID, opts))).toContain(
      'Pricing to be confirmed'
    );
  });
  it('refuses a deleted deal and an unauthorized caller without rendering or auditing', async () => {
    h.results = [[]];
    await expect(exportAgencyProposal(admin, ID, opts)).rejects.toBeInstanceOf(AppError);
    await expect(exportAgencyProposal(unauthorized, ID, opts)).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    expect(h.audit).not.toHaveBeenCalled();
  });
});

describe('offline guard', () => {
  it('fails an unmocked fetch', () => {
    expect(() => fetch('https://example.test')).toThrow(/unmocked network call/);
    networkCalls.length = 0;
  });
});
