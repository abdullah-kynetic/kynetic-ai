import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { saveAuditInputs } from '@/server/agency/audit-inputs';
import { ensurePhase1Catalog, listPricingCatalog } from '@/server/agency/pricing';
import { readinessFor } from '@/server/agency/catalog-readiness';
import { createAgencyProspect, moveProspectsToSales } from '@/server/agency/prospects';
import { priceFromAudit } from '@/server/agency/value-pricing-service';
import {
  buildCatalogQuote,
  recordCatalogOverrides
} from '@/server/proposals/catalog-quote-service';
import { agencyAdmin, setupAgency } from '../helpers/agency';
import type { Db } from '@/server/db/client';

// SPEC-PR-03-A4 and SPEC-PR-05-A5..A7. Synthetic data only.
let agency: Awaited<ReturnType<typeof setupAgency>>;
let db: Db;
const typicalAudit = {
  newLeadsPerMonth: 30,
  leadToJobRatePct: 25,
  missedCallsPerMonth: 12,
  quotesPerMonth: 10,
  quoteCloseRatePct: 35,
  pastContacts: 800,
  avgJobRevenueDollars: 25000,
  locations: 1,
  founder: false
};
let n = 0;
async function dealWithAudit(extra: Partial<typeof typicalAudit> = {}) {
  n += 1;
  const p = await createAgencyProspect(
    agencyAdmin,
    {
      businessName: `Catalog Quote ${n}`,
      source: 'manual',
      email: `catalog-quote-${n}@example.test`
    },
    { db }
  );
  await saveAuditInputs(agencyAdmin, { ...typicalAudit, ...extra, prospectId: p.id }, { db });
  await moveProspectsToSales(agencyAdmin, [p.id], { db });
  const [moved] = await agency.test
    .admin`select moved_deal_id from agency_prospects where id = ${p.id}`;
  return moved!.moved_deal_id as string;
}

beforeAll(async () => {
  agency = await setupAgency();
  db = agency.db;
  await ensurePhase1Catalog(agencyAdmin, { db });
});
afterAll(async () => {
  await agency?.close();
});

describe('catalog in the proposal screen', () => {
  it('SPEC-PR-03-A4 every seeded catalog row carries a readiness value', async () => {
    const items = await listPricingCatalog(agencyAdmin, { db });
    expect(items.length).toBeGreaterThanOrEqual(9);
    for (const i of items) expect(readinessFor(i.key), i.key).not.toBeNull();
  });

  it('SPEC-PR-05-A5 the catalog key quote_follow_up uses the quote follow-up value model', async () => {
    const dealId = await dealWithAudit();
    const q = await priceFromAudit(
      agencyAdmin,
      { dealId, systemKeys: ['quote_follow_up', 'full_seo'] },
      { db }
    );
    expect(q.lines.map((l) => l.key)).toEqual(['quote_follow_up', 'full_seo']);
    expect(q.lines[0]!.hasValueModel).toBe(true);
    // S4-C1: full SEO now has its own value model too.
    expect(q.lines[1]!.hasValueModel).toBe(true);
  });

  it('SPEC-PR-05-A6 prices the chosen systems from the latest audit and returns lines, totals and flags', async () => {
    const dealId = await dealWithAudit({ founder: true, locations: 2 });
    const q = await buildCatalogQuote(
      agencyAdmin,
      {
        dealId,
        systemKeys: ['quote_follow_up', 'reactivation'],
        term: '6',
        consentOnFile: false
      },
      { db }
    );
    expect(q.lines).toHaveLength(2);
    expect(q.locations).toBe(2);
    expect(q.founderPercent).toBe(30);
    expect(q.final.termDiscountPercent).toBe(10);
    expect(q.schedule[0]!.cents + q.schedule[1]!.cents).toBe(q.final.setupCents);
    expect(q.flags.map((f) => f.key)).toEqual(['reactivation']);
    expect(q.estimateLine).toMatch(/^Estimates only/);
  });

  it('SPEC-PR-05-A7 recording overrides writes one proposal.price.override row each', async () => {
    const dealId = await dealWithAudit();
    const r = await recordCatalogOverrides(
      agencyAdmin,
      {
        dealId,
        systemKeys: ['quote_follow_up', 'full_seo'],
        overrides: [
          { key: 'full_seo', monthlyCents: 80000, reason: 'Pilot month' },
          { key: 'quote_follow_up', setupCents: 150000, reason: 'Referral' }
        ]
      },
      { db }
    );
    expect(r.audited).toBe(2);
    const rows = await agency.test.admin.unsafe(
      `select after from audit_log where action='proposal.price.override' and entity_id='${dealId}'`
    );
    expect(rows).toHaveLength(2);
    await expect(
      recordCatalogOverrides(
        agencyAdmin,
        {
          dealId,
          systemKeys: ['full_seo'],
          overrides: [{ key: 'full_seo', monthlyCents: 1, reason: '' }]
        },
        { db }
      )
    ).rejects.toThrow();
  });
});
