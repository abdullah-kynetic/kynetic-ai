import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { saveAuditInputs } from '@/server/agency/audit-inputs';
import { createCatalogItem, updatePricingSettings } from '@/server/agency/pricing';
import { createAgencyProspect } from '@/server/agency/prospects';
import {
  listValueAssumptions,
  priceFromAudit,
  updateValueAssumption
} from '@/server/agency/value-pricing-service';
import { agencyAdmin, setupAgency } from '../helpers/agency';
import type { Db } from '@/server/db/client';

// SPEC-PR-12. Synthetic data only.
let agency: Awaited<ReturnType<typeof setupAgency>>;
let db: Db;
const vaCaller = { id: agencyAdmin.id, kyneticRole: 'va' as never };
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
const items = [
  ['speed_to_lead', 2000, 400],
  ['missed_call_textback', 1500, 300],
  ['quote_followup', 2000, 400],
  ['reactivation', 1500, 300],
  ['review_requests', 1000, 200],
  ['full_seo', 2500, 1000],
  ['ai_receptionist', 2000, 500],
  ['estimate_reminders', 500, 100],
  ['referral_requests', 1000, 200],
  ['quote_calculator', 2500, 300]
] as const;
const fiveKeys = items.slice(0, 5).map((i) => i[0]);
let n = 0;
const prospect = async () => {
  n += 1;
  return (
    await createAgencyProspect(
      agencyAdmin,
      {
        businessName: `Value Pricing ${n}`,
        source: 'manual',
        email: `value-${n}@example.test`
      },
      { db }
    )
  ).id;
};

beforeAll(async () => {
  agency = await setupAgency();
  db = agency.db;
  for (const [i, [key, setup, monthly]] of items.entries())
    await createCatalogItem(
      agencyAdmin,
      {
        key,
        name: key,
        phase: 1,
        setupCents: setup * 100,
        monthlyCents: monthly * 100,
        anchorSetupCents: setup * 100,
        anchorMonthlyCents: monthly * 100,
        needsConsent: false,
        sortOrder: i
      },
      { db }
    );
});
afterAll(async () => {
  await agency?.close();
});

describe('value pricing service', () => {
  it('SPEC-PR-12-A12 prices the five systems from the latest saved audit version using catalog anchors', async () => {
    const id = await prospect();
    await saveAuditInputs(
      agencyAdmin,
      { ...typicalAudit, prospectId: id, avgJobRevenueDollars: 1000 },
      { db }
    );
    await saveAuditInputs(agencyAdmin, { ...typicalAudit, prospectId: id }, { db });
    const q = await priceFromAudit(agencyAdmin, { prospectId: id, systemKeys: fiveKeys }, { db });
    expect(q.auditVersion).toBe(2);
    expect(q.totals).toEqual({ setupCents: 800_000, monthlyCents: 160_000 });
    expect(q.flag).toBeNull();
    expect(q.systems).toHaveLength(5);
  });

  it('SPEC-PR-12-A13 a price below the floor after the 10x check raises a flag and one audit row', async () => {
    const id = await prospect();
    await saveAuditInputs(
      agencyAdmin,
      { ...typicalAudit, prospectId: id, avgJobRevenueDollars: 4000 },
      { db }
    );
    const q = await priceFromAudit(
      agencyAdmin,
      { prospectId: id, systemKeys: ['quote_followup', 'reactivation'] },
      { db }
    );
    expect(q.flag?.reason).toBe('below_floor_after_ten_x_check');
    const rows = await agency.test.admin.unsafe(
      `select after from audit_log where action='pricing.value.flag'`
    );
    expect(rows).toHaveLength(1);
  });

  it('SPEC-PR-12-A14 editing an assumption or a setting changes the next price and is audited', async () => {
    const id = await prospect();
    await saveAuditInputs(agencyAdmin, { ...typicalAudit, prospectId: id }, { db });
    const keys = ['reactivation'];
    const before = await priceFromAudit(agencyAdmin, { prospectId: id, systemKeys: keys }, { db });
    await updateValueAssumption(agencyAdmin, { key: 'typical_past_contacts', value: 400 }, { db });
    const after = await priceFromAudit(agencyAdmin, { prospectId: id, systemKeys: keys }, { db });
    expect(after.totals.setupCents).toBeGreaterThan(before.totals.setupCents);
    const rows = await agency.test.admin.unsafe(
      `select before, after from audit_log where action='pricing.value_assumption.update'`
    );
    expect(rows).toHaveLength(1);
    await updatePricingSettings(agencyAdmin, { floorPercent: 80 }, { db });
    const floored = await priceFromAudit(
      agencyAdmin,
      { prospectId: id, systemKeys: ['review_requests'] },
      { db }
    );
    expect(floored.totals.setupCents).toBeGreaterThanOrEqual(80_000);
    expect((await listValueAssumptions(agencyAdmin, { db })).typical_past_contacts).toBe(400);
  });

  it('SPEC-PR-12-A15 a non-admin caller is refused and a prospect with no audit numbers is not found', async () => {
    const id = await prospect();
    await expect(
      priceFromAudit(vaCaller, { prospectId: id, systemKeys: ['quote_followup'] }, { db })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(listValueAssumptions(vaCaller, { db })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(
      priceFromAudit(agencyAdmin, { prospectId: id, systemKeys: ['quote_followup'] }, { db })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      updateValueAssumption(agencyAdmin, { key: 'no_such_key', value: 1 }, { db })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('SPEC-PR-12-A22 the catalog speed-to-lead row is priced on the bundle, so missed calls count', async () => {
    const id = await prospect();
    await saveAuditInputs(
      agencyAdmin,
      { ...typicalAudit, prospectId: id, missedCallsPerMonth: 24 },
      { db }
    );
    const q = await priceFromAudit(
      agencyAdmin,
      { prospectId: id, systemKeys: ['speed_to_lead'] },
      { db }
    );
    // Typical: speed 3.6 jobs + text-back 3.6 jobs. Double the missed calls: 3.6 + 7.2 = 1.5x of typical.
    expect(q.lines[0]!.key).toBe('speed_to_lead');
    expect(q.lines[0]!.ratioBps).toBe(15_000);
    expect(q.totals).toEqual({ setupCents: 300_000, monthlyCents: 60_000 });
  });

  it('SPEC-PR-12-A23 the five new catalog systems have a value model and price from the audit', async () => {
    const id = await prospect();
    await saveAuditInputs(
      agencyAdmin,
      { ...typicalAudit, prospectId: id, newLeadsPerMonth: 60 },
      { db }
    );
    const keys = items.slice(5).map((i) => i[0]);
    const q = await priceFromAudit(agencyAdmin, { prospectId: id, systemKeys: keys }, { db });
    expect(q.lines.every((l) => l.hasValueModel)).toBe(true);
    const by = Object.fromEntries(q.lines.map((l) => [l.key, l.ratioBps]));
    expect(by.full_seo).toBe(20_000);
    expect(by.quote_calculator).toBe(20_000);
    expect(by.referral_requests).toBe(20_000);
    expect(by.ai_receptionist).toBe(10_000);
  });
});
