import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { setupAgency, agencyAdmin as caller } from '../helpers/agency';
import {
  ensurePhase1Catalog,
  listPricingCatalog,
  setCatalogItemStatus,
  updateCatalogItem
} from '@/server/agency/pricing';

let a: Awaited<ReturnType<typeof setupAgency>>;
beforeAll(async () => {
  a = await setupAgency();
});
afterAll(async () => {
  await a?.close();
});

const EXPECTED: Record<string, [number, number, string]> = {
  quote_follow_up: [200000, 40000, 'draft'],
  reactivation: [150000, 30000, 'draft'],
  speed_to_lead: [300000, 60000, 'draft'],
  review_requests: [100000, 20000, 'draft'],
  full_seo: [250000, 100000, 'draft'],
  referral_requests: [100000, 20000, 'draft'],
  quote_calculator: [250000, 30000, 'draft']
};

describe('SPEC-PR-02 Phase 1 catalog seed', () => {
  it('SPEC-PR-02-A1 seeds seven rows with the exact prices, draft marks and placements', async () => {
    expect(await ensurePhase1Catalog(caller, { db: a.db })).toBe(7);
    const items = await listPricingCatalog(caller, { db: a.db });
    const rows = items.filter((i) => i.key in EXPECTED);
    expect(rows).toHaveLength(7);
    for (const i of rows) {
      const [setup, monthly, status] = EXPECTED[i.key]!;
      expect([i.setupCents, i.monthlyCents, i.status, i.phase]).toEqual([
        setup,
        monthly,
        status,
        1
      ]);
    }
  });

  it('SPEC-PR-02-A1b receptionist and estimate reminders have no row; SEO is an add-on and the calculator a wedge', async () => {
    const items = await listPricingCatalog(caller, { db: a.db });
    const keys = items.map((i) => i.key);
    expect(keys).not.toContain('ai_receptionist');
    expect(keys).not.toContain('estimate_reminders');
    const place = Object.fromEntries(items.map((i) => [i.key, i.placement]));
    expect(place.full_seo).toBe('add_on');
    expect(place.quote_calculator).toBe('custom_project');
    expect(place.speed_to_lead).toBe('core');
  });

  it('SPEC-PR-02-A2 reactivation requires documented consent and no other system does', async () => {
    const items = await listPricingCatalog(caller, { db: a.db });
    expect(items.filter((i) => i.needsConsent).map((i) => i.key)).toEqual(['reactivation']);
  });

  it('SPEC-PR-02-A3 a second run adds nothing and keeps an edited price', async () => {
    const [seo] = (await listPricingCatalog(caller, { db: a.db })).filter(
      (i) => i.key === 'full_seo'
    );
    await updateCatalogItem(caller, { id: seo!.id, setupCents: 123400 }, { db: a.db });
    expect(await ensurePhase1Catalog(caller, { db: a.db })).toBe(0);
    const again = (await listPricingCatalog(caller, { db: a.db })).find(
      (i) => i.key === 'full_seo'
    );
    expect(again!.setupCents).toBe(123400);
  });

  it('SPEC-PR-02-A4 every seeded row is editable and a draft can be approved', async () => {
    const items = (await listPricingCatalog(caller, { db: a.db })).filter((i) => i.key in EXPECTED);
    for (const i of items) {
      const u = await updateCatalogItem(
        caller,
        { id: i.id, monthlyCents: i.monthlyCents + 100 },
        { db: a.db }
      );
      expect(u.monthlyCents).toBe(i.monthlyCents + 100);
    }
    const draft = items.find((i) => i.status === 'draft')!;
    const ok = await setCatalogItemStatus(
      caller,
      { id: draft.id, status: 'approved' },
      { db: a.db }
    );
    expect(ok.status).toBe('approved');
  });

  it('SPEC-PR-02-A5 the seed writes one audit row', async () => {
    const rows = await a.test.admin.unsafe(
      `select after from audit_log where action = 'pricing.catalog.seed'`
    );
    expect(rows).toHaveLength(1);
  });
});
