import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { setupAgency, agencyAdmin as caller } from '../helpers/agency';
import { claimFounderSlot, getFounderStatus } from '@/server/agency/founder';
import { moveClientLifecycle } from '@/server/admin';
import { IDS } from '../helpers/fixtures';
import { priceTerm } from '@/server/agency/contract-terms';
import { founderPriceFor } from '@/server/agency/founder';

let a: Awaited<ReturnType<typeof setupAgency>>;
const opts = () => ({ db: a.db });
const admin = { userId: IDS.admin, role: 'admin' as const };
beforeAll(async () => {
  a = await setupAgency();
});
afterAll(async () => {
  await a?.close();
});

describe('SPEC-PR-02 founder lock on cancel', () => {
  it('SPEC-PR-02-A4 moving a founder client to churned releases the lock', async () => {
    await claimFounderSlot(caller, { clientTenantId: IDS.tenantA }, opts());
    expect((await getFounderStatus(caller, IDS.tenantA, opts())).isFounder).toBe(true);
    await moveClientLifecycle(admin, IDS.tenantA, 'churned', opts());
    const s = await getFounderStatus(caller, IDS.tenantA, opts());
    expect(s.isFounder).toBe(false);
    expect(s.releasedAt).not.toBeNull();
  });

  it('SPEC-PR-02-A4 moving a non-founder client to churned changes nothing else', async () => {
    await moveClientLifecycle(admin, IDS.tenantB, 'churned', opts());
    expect((await getFounderStatus(caller, IDS.tenantB, opts())).isFounder).toBe(false);
  });
});

describe('SPEC-PR-15 term discounts stack on founderPriceFor', () => {
  it('SPEC-PR-15-A1 founder price then 12-month discount multiplies, setup keeps founder only', async () => {
    await claimFounderSlot(caller, { clientTenantId: IDS.tenantB }, opts());
    const f = await founderPriceFor(
      caller,
      { clientTenantId: IDS.tenantB, setupCents: 800000, monthlyCents: 160000 },
      opts()
    );
    expect(f).toMatchObject({ founder: true, setupCents: 560000, monthlyCents: 112000 });
    const t = priceTerm({
      setupCents: 800000,
      monthlyCents: 160000,
      founderPercent: f.percent,
      term: '12',
      termDiscount6Percent: 10,
      termDiscount12Percent: 15,
      goLiveDate: null
    });
    expect(t.setupCents).toBe(f.setupCents);
    expect(t.monthlyBeforeTermCents).toBe(f.monthlyCents);
    expect(t.monthlyCents).toBe(95200);
  });
});
