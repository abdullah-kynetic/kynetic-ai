import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  getLatestAuditInputs,
  listAuditInputVersions,
  saveAuditInputs
} from '@/server/agency/audit-inputs';
import { createAgencyProspect, moveProspectsToSales } from '@/server/agency/prospects';
import { agencyAdmin, setupAgency } from '../helpers/agency';
import { IDS } from '../helpers/fixtures';
import type { Db } from '@/server/db/client';

// SPEC-PR-11. Synthetic data only.
let agency: Awaited<ReturnType<typeof setupAgency>>;
let db: Db;
const base = {
  newLeadsPerMonth: 40,
  leadToJobRatePct: 25,
  missedCallsPerMonth: 12,
  quotesPerMonth: 18,
  quoteCloseRatePct: 30,
  pastContacts: 900,
  avgJobRevenueDollars: 24000,
  locations: 1,
  founder: false
};
let n = 0;
const prospect = async (name: string) => {
  n += 1;
  return (
    await createAgencyProspect(
      agencyAdmin,
      {
        businessName: name,
        source: 'manual',
        email: `audit-inputs-${n}@example.test`
      },
      { db }
    )
  ).id;
};

beforeAll(async () => {
  agency = await setupAgency();
  db = agency.db;
});
afterAll(async () => {
  await agency?.close();
});

describe('audit inputs', () => {
  it('SPEC-PR-11-A1/A2: a prospect holds several saved versions, newest first, each with its own numbers', async () => {
    const id = await prospect('Versions One');
    const v1 = await saveAuditInputs(agencyAdmin, { ...base, prospectId: id }, { db });
    const v2 = await saveAuditInputs(
      agencyAdmin,
      {
        ...base,
        prospectId: id,
        newLeadsPerMonth: 55,
        founder: true,
        note: 'second call'
      },
      { db }
    );
    expect([v1.version, v2.version]).toEqual([1, 2]);
    const list = await listAuditInputVersions(agencyAdmin, { prospectId: id }, { db });
    expect(list.map((r) => r.version)).toEqual([2, 1]);
    expect(list[0]).toMatchObject({
      newLeadsPerMonth: 55,
      founder: true,
      note: 'second call'
    });
    expect(list[1]).toMatchObject({ newLeadsPerMonth: 40, founder: false });
    expect((await getLatestAuditInputs(agencyAdmin, { prospectId: id }, { db }))?.version).toBe(2);
  });

  it('SPEC-PR-11-A1: a subject with no saves has no latest version', async () => {
    const id = await prospect('Empty One');
    expect(await getLatestAuditInputs(agencyAdmin, { prospectId: id }, { db })).toBeNull();
    expect(await listAuditInputVersions(agencyAdmin, { prospectId: id }, { db })).toEqual([]);
  });

  it('SPEC-PR-11-A5: refuses both ids, neither id and an unknown id', async () => {
    const id = await prospect('Subject Check');
    const zero = '00000000-0000-4000-8000-000000000000';
    await expect(
      saveAuditInputs(agencyAdmin, { ...base, prospectId: id, dealId: zero }, { db })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(saveAuditInputs(agencyAdmin, { ...base }, { db })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
    await expect(
      saveAuditInputs(agencyAdmin, { ...base, prospectId: zero }, { db })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      saveAuditInputs(agencyAdmin, { ...base, dealId: zero }, { db })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('SPEC-PR-11-A6: the app role cannot change or delete a saved version', async () => {
    const id = await prospect('Append Only');
    await saveAuditInputs(agencyAdmin, { ...base, prospectId: id }, { db });
    await expect(
      agency.test.app`update agency_audit_inputs set locations = 9 where prospect_id = ${id}`
    ).rejects.toThrow();
    await expect(
      agency.test.app`delete from agency_audit_inputs where prospect_id = ${id}`
    ).rejects.toThrow();
    const [row] = await agency.test
      .admin`select locations from agency_audit_inputs where prospect_id = ${id}`;
    expect(row!.locations).toBe(1);
  });

  it('SPEC-PR-11-A7: a prospect that moved to Sales saves onto the deal and the deal reads its older versions in one sequence', async () => {
    const id = await prospect('Moves To Sales');
    await saveAuditInputs(agencyAdmin, { ...base, prospectId: id }, { db });
    await moveProspectsToSales(agencyAdmin, [id], { db });
    const [moved] = await agency.test
      .admin`select moved_deal_id from agency_prospects where id = ${id}`;
    const dealId = moved!.moved_deal_id as string;
    expect(dealId).toBeTruthy();
    const v2 = await saveAuditInputs(
      agencyAdmin,
      { ...base, prospectId: id, locations: 3 },
      { db }
    );
    expect(v2.version).toBe(2);
    expect(v2.dealId).toBe(dealId);
    const list = await listAuditInputVersions(agencyAdmin, { dealId }, { db });
    expect(list.map((r) => r.version)).toEqual([2, 1]);
    expect(list.map((r) => r.locations)).toEqual([3, 1]);
    // The prospect side reads the same lineage.
    const viaProspect = await listAuditInputVersions(agencyAdmin, { prospectId: id }, { db });
    expect(viaProspect.map((r) => r.version)).toEqual([2, 1]);
  });

  it('SPEC-PR-11-A8: a non-admin staff caller is refused', async () => {
    const id = await prospect('Not Admin');
    const va = { id: IDS.admin, kyneticRole: 'va' as const };
    await expect(saveAuditInputs(va, { ...base, prospectId: id }, { db })).rejects.toThrow();
    await expect(listAuditInputVersions(va, { prospectId: id }, { db })).rejects.toThrow();
  });

  it('SPEC-PR-11-A9: each save writes one audit row with the version and subject, not the numbers', async () => {
    const id = await prospect('Audit Row');
    await saveAuditInputs(agencyAdmin, { ...base, prospectId: id, newLeadsPerMonth: 4242 }, { db });
    const rows = await agency.test.admin`select action, entity, entity_id, after
      from audit_log where action = 'audit_inputs.save' and tenant_id = ${agency.tenantId}
      and after->>'subject_id' = ${id}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.after).toMatchObject({ version: 1, subject: 'prospect' });
    expect(JSON.stringify(rows[0]!.after)).not.toContain('4242');
  });
});
