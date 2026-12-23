import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { setupAgency, agencyAdmin as caller } from '../helpers/agency';
import { withTenant } from '@/server/tenancy';
import {
  createCatalogItem,
  getPricingSettings,
  listPricingCatalog,
  setCatalogItemStatus,
  updateCatalogItem,
  updatePricingSettings
} from '@/server/agency/pricing';

let a: Awaited<ReturnType<typeof setupAgency>>;
beforeAll(async () => {
  a = await setupAgency();
});
afterAll(async () => {
  await a?.close();
});

const auditRows = async (action: string) =>
  a.test.admin.unsafe(
    `select before, after from audit_log where action = '${action}' order by created_at`
  );

describe('SPEC-PR-01 pricing settings', () => {
  it('SPEC-PR-01-A1 first read loads the defaults from the database', async () => {
    const s = await getPricingSettings(caller, { db: a.db });
    expect(s).toMatchObject({
      floorPercent: 50,
      ratioCapPercent: null,
      founderPercent: 30,
      founderSlots: 3,
      extraLocationSetupPercent: 25,
      extraLocationMonthlyPercent: 30,
      termDiscount6Percent: 10,
      termDiscount12Percent: 15,
      tenXMultiple: 10
    });
  });

  it('SPEC-PR-01-A2 an edit changes the row, records the editor and writes one audit row', async () => {
    const after = await updatePricingSettings(
      caller,
      { floorPercent: 60, ratioCapPercent: 400 },
      { db: a.db }
    );
    expect(after).toMatchObject({
      floorPercent: 60,
      ratioCapPercent: 400,
      founderPercent: 30
    });
    const [row] = await a.test.admin.unsafe(
      `select updated_by from pricing_settings where tenant_id = '${a.tenantId}'`
    );
    expect(row!.updated_by).toBe(caller.id);
    const rows = await auditRows('pricing.settings.update');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.before).toEqual({
      floorPercent: 50,
      ratioCapPercent: null
    });
    expect(rows[0]!.after).toEqual({ floorPercent: 60, ratioCapPercent: 400 });
    expect((await getPricingSettings(caller, { db: a.db })).floorPercent).toBe(60);
  });

  it('SPEC-PR-01-A3 a VA is refused and a client tenant sees no pricing rows', async () => {
    const va = { id: caller.id, kyneticRole: 'va' as const };
    await expect(getPricingSettings(va, { db: a.db })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(
      updatePricingSettings(va, { floorPercent: 1 }, { db: a.db })
    ).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(
      getPricingSettings({ id: caller.id, kyneticRole: null }, { db: a.db })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const clientRows = await withTenant(
      { tenantId: a.seeded.a.tenantId, userId: caller.id, role: 'admin' },
      (tx) => tx.execute(sql`select tenant_id from pricing_settings`),
      { db: a.db }
    );
    expect(clientRows).toHaveLength(0);
    const clientItems = await withTenant(
      { tenantId: a.seeded.a.tenantId, userId: caller.id, role: 'admin' },
      (tx) => tx.execute(sql`select id from pricing_catalog_items`),
      { db: a.db }
    );
    expect(clientItems).toHaveLength(0);
  });

  it('SPEC-PR-01-A4 out-of-range values and unknown keys are rejected and change nothing', async () => {
    const before = await getPricingSettings(caller, { db: a.db });
    for (const bad of [
      { floorPercent: 101 },
      { founderPercent: -1 },
      { tenXMultiple: 0 },
      { ratioCapPercent: 50 },
      { floorPercent: 1.5 },
      { nonsense: 1 },
      {}
    ]) {
      await expect(updatePricingSettings(caller, bad, { db: a.db })).rejects.toMatchObject({
        code: 'VALIDATION_FAILED'
      });
    }
    await expect(
      createCatalogItem(
        caller,
        {
          key: 'bad_price',
          name: 'Bad',
          phase: 1,
          setupCents: -5,
          monthlyCents: 0,
          anchorSetupCents: null,
          anchorMonthlyCents: null,
          needsConsent: false,
          sortOrder: 0
        },
        { db: a.db }
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await getPricingSettings(caller, { db: a.db })).toEqual(before);
  });

  it('SPEC-PR-01-A5 a catalog system is created as draft, edited, approved and returned to draft with audit', async () => {
    const created = await createCatalogItem(
      caller,
      {
        key: 'sample_system',
        name: 'Sample system',
        phase: 1,
        setupCents: 123400,
        monthlyCents: 5600,
        anchorSetupCents: null,
        anchorMonthlyCents: null,
        needsConsent: true,
        sortOrder: 1
      },
      { db: a.db }
    );
    expect(created).toMatchObject({
      status: 'draft',
      setupCents: 123400,
      needsConsent: true
    });
    await expect(
      createCatalogItem(
        caller,
        {
          key: 'sample_system',
          name: 'Again',
          phase: 1,
          setupCents: 1,
          monthlyCents: 1,
          anchorSetupCents: null,
          anchorMonthlyCents: null,
          needsConsent: false,
          sortOrder: 0
        },
        { db: a.db }
      )
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const edited = await updateCatalogItem(
      caller,
      { id: created.id, setupCents: 150000, anchorMonthlyCents: 7000 },
      { db: a.db }
    );
    expect(edited).toMatchObject({
      setupCents: 150000,
      anchorMonthlyCents: 7000,
      name: 'Sample system'
    });
    expect(
      (await setCatalogItemStatus(caller, { id: created.id, status: 'approved' }, { db: a.db }))
        .status
    ).toBe('approved');
    expect(
      (await setCatalogItemStatus(caller, { id: created.id, status: 'draft' }, { db: a.db })).status
    ).toBe('draft');
    expect(await listPricingCatalog(caller, { db: a.db })).toHaveLength(1);
    expect((await auditRows('pricing.catalog.create')).length).toBe(1);
    expect((await auditRows('pricing.catalog.update')).length).toBe(1);
    const statuses = await auditRows('pricing.catalog.status');
    expect(statuses.map((r) => r.after)).toEqual([{ status: 'approved' }, { status: 'draft' }]);
    await expect(
      setCatalogItemStatus(
        caller,
        { id: '00000000-0000-4000-8000-000000000000', status: 'approved' },
        { db: a.db }
      )
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
