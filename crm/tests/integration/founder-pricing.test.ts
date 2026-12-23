import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { setupAgency, agencyAdmin as caller } from '../helpers/agency';
import { updatePricingSettings } from '@/server/agency/pricing';
import {
  claimFounderSlot,
  founderPriceFor,
  getFounderStatus,
  listFounders,
  releaseFounderLock
} from '@/server/agency/founder';

let a: Awaited<ReturnType<typeof setupAgency>>;
const opts = () => ({ db: a.db });
const client = (n: number) => `aaaaaaaa-0000-4000-8000-00000000000${n}`;
beforeAll(async () => {
  a = await setupAgency();
  for (let n = 1; n <= 6; n++)
    await a.test.admin.unsafe(
      `insert into tenants (id, slug, name, plan, timezone) values ('${client(n)}','founder-c${n}','Founder Test ${n}','founding','America/Los_Angeles')`
    );
});
afterAll(async () => {
  await a?.close();
});

describe('SPEC-PR-02 founder pricing', () => {
  it('SPEC-PR-02-A1 the first three clients are founders and the fourth gets none', async () => {
    for (const n of [1, 2, 3]) {
      const r = await claimFounderSlot(caller, { clientTenantId: client(n) }, opts());
      expect(r).toMatchObject({ founder: true, percent: 30, slot: n });
    }
    const fourth = await claimFounderSlot(caller, { clientTenantId: client(4) }, opts());
    expect(fourth).toMatchObject({ founder: false, slot: null });
    expect(await listFounders(caller, opts())).toHaveLength(3);
    expect((await getFounderStatus(caller, client(4), opts())).isFounder).toBe(false);
  });

  it('SPEC-PR-02-A2 claiming twice for the same client is idempotent', async () => {
    const r = await claimFounderSlot(caller, { clientTenantId: client(2) }, opts());
    expect(r).toMatchObject({ founder: true, slot: 2 });
    expect(await listFounders(caller, opts())).toHaveLength(3);
  });

  it('SPEC-PR-02-A3 a founder keeps the discount on a later system; a non-founder pays full', async () => {
    const added = await founderPriceFor(
      caller,
      { clientTenantId: client(1), setupCents: 150000, monthlyCents: 30000 },
      opts()
    );
    expect(added).toEqual({
      founder: true,
      percent: 30,
      setupCents: 105000,
      monthlyCents: 21000
    });
    const full = await founderPriceFor(
      caller,
      { clientTenantId: client(4), setupCents: 150000, monthlyCents: 30000 },
      opts()
    );
    expect(full).toEqual({
      founder: false,
      percent: 0,
      setupCents: 150000,
      monthlyCents: 30000
    });
  });

  it('SPEC-PR-02-A4 release ends the lock and the slot does not return to the pool by default', async () => {
    const out = await releaseFounderLock(caller, { clientTenantId: client(3) }, opts());
    expect(out).toMatchObject({ released: true, slotReturned: false });
    const price = await founderPriceFor(
      caller,
      { clientTenantId: client(3), setupCents: 100000, monthlyCents: 10000 },
      opts()
    );
    expect(price.founder).toBe(false);
    expect(price.setupCents).toBe(100000);
    // The slot is still spent: a new client gets nothing, and the released client cannot re-claim.
    expect((await claimFounderSlot(caller, { clientTenantId: client(5) }, opts())).founder).toBe(
      false
    );
    expect((await claimFounderSlot(caller, { clientTenantId: client(3) }, opts())).founder).toBe(
      false
    );
  });

  it('SPEC-PR-02-A5 with the return flag on, a released slot goes to the next client', async () => {
    await updatePricingSettings(caller, { founderSlotReturnsOnCancel: true }, opts());
    const r = await claimFounderSlot(caller, { clientTenantId: client(5) }, opts());
    expect(r).toMatchObject({ founder: true, percent: 30 });
    // Released client still cannot take a slot back by claiming again.
    expect((await claimFounderSlot(caller, { clientTenantId: client(3) }, opts())).founder).toBe(
      false
    );
    await updatePricingSettings(caller, { founderSlotReturnsOnCancel: false }, opts());
  });

  it('SPEC-PR-02-A6 a VA is refused, an unknown client is NOT_FOUND, a client tenant sees no rows', async () => {
    const va = { id: caller.id, kyneticRole: 'va' as const };
    await expect(listFounders(va, opts())).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(claimFounderSlot(va, { clientTenantId: client(6) }, opts())).rejects.toMatchObject(
      { code: 'FORBIDDEN' }
    );
    await expect(
      claimFounderSlot(caller, { clientTenantId: '99999999-0000-4000-8000-000000000000' }, opts())
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const rows = await a.test.app.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${client(1)}, true), set_config('app.role', 'owner', true)`;
      return tx`select * from founder_clients`;
    });
    expect(rows).toHaveLength(0);
  });

  it('SPEC-PR-02-A7 a changed percent or slot count changes the next result', async () => {
    await updatePricingSettings(caller, { founderPercent: 20, founderSlots: 10 }, opts());
    const r = await claimFounderSlot(caller, { clientTenantId: client(6) }, opts());
    expect(r).toMatchObject({ founder: true, percent: 20 });
    const price = await founderPriceFor(
      caller,
      { clientTenantId: client(6), setupCents: 100000, monthlyCents: 10000 },
      opts()
    );
    expect(price.setupCents).toBe(80000);
  });
});
