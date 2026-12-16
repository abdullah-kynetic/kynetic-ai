import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getTodayData } from '@/server/admin';
import { createAgencyLead, getAgencyPipeline, moveAgencyDeal } from '@/server/agency';
import { saveAgencyTerms } from '@/server/agency/billing';
import { createAgencyContract } from '@/server/agency/contracts';
import { loadAgencyKpis } from '@/server/agency/today-kpis-load';
import { setupAgency, agencyAdmin } from '../helpers/agency';
import { IDS } from '../helpers/fixtures';
import type { Db } from '@/server/db/client';

let agency: Awaited<ReturnType<typeof setupAgency>>;
let db: Db;
const now = new Date('2026-12-16T20:00:00Z');

beforeAll(async () => {
  agency = await setupAgency();
  db = agency.db;
});
afterAll(async () => {
  await agency?.close();
});

describe('T1-F agency Today KPIs, L6 close call stage move and L14 Today', () => {
  it('T1-F-B1 empty workspace has no invented numbers', async () => {
    const k = await loadAgencyKpis(agencyAdmin, { db, now });
    expect(k).toMatchObject({
      signedThisWeek: 0,
      callsToAuditBooked: { booked: 0, calls: 0 },
      mrrCents: 0,
      cashCollectedMonthCents: 0
    });
    expect(k.auditToProposal.rate).toBeNull();
    expect(k.proposalToSigned.rate).toBeNull();
  });

  it('T1-F-B2 L6 moving a deal through audit, proposal and won changes the seven numbers', async () => {
    const { stages } = await getAgencyPipeline(agencyAdmin, { db });
    const stage = (name: string) => stages.find((s) => s.name === name)!.id;
    let n = 0;
    const mk = async (name: string) =>
      createAgencyLead(
        agencyAdmin,
        {
          firstName: name,
          email: `${name.toLowerCase().replaceAll(' ', '-')}@example.test`,
          direction: 'outbound',
          channel: 'cold_call',
          phone: `+1202555014${n++}`,
          state: 'CA'
        },
        { db }
      );
    const audit = await mk('KPI Audit Pending');
    const proposal = await mk('KPI Proposal');
    const won = await mk('KPI Won');
    await moveAgencyDeal(agencyAdmin, audit.dealId, stage('Contacted'), { db });
    await moveAgencyDeal(agencyAdmin, proposal.dealId, stage('Proposal Sent'), { db });
    await moveAgencyDeal(agencyAdmin, won.dealId, stage('Won'), { db });
    await saveAgencyTerms(
      agencyAdmin,
      {
        dealId: won.dealId,
        currency: 'USD',
        setupCents: 0,
        monthlyCents: 120_000,
        installments: []
      },
      { db }
    );
    const contract = await createAgencyContract(
      agencyAdmin,
      { dealId: won.dealId, title: 'Synthetic agreement' },
      { db }
    );
    await agency.test
      .admin`update agency_contracts set status = 'signed', signed_on = '2026-12-15' where id = ${(contract as { id: string }).id}`;
    await agency.test
      .admin`insert into agency_revenue_entries (tenant_id, received_on, amount_cents, note, created_by)
      values (${agency.tenantId}, '2026-12-03', 60000, 'Synthetic', ${IDS.admin}),
             (${agency.tenantId}, '2026-11-03', 99999, 'Synthetic', ${IDS.admin})`;
    await agency.test
      .admin`insert into agency_call_attempts (tenant_id, contact_id, event_id, request_hash, outcome, logged_by, logged_at)
      values (${agency.tenantId}, ${audit.contactId}, gen_random_uuid(), repeat('a', 64), 'interested', ${IDS.admin}, '2026-12-15T18:00:00Z'),
             (${agency.tenantId}, ${audit.contactId}, gen_random_uuid(), repeat('b', 64), 'no_answer', ${IDS.admin}, '2026-12-14T18:00:00Z')`;

    const k = await loadAgencyKpis(agencyAdmin, { db, now });
    expect(k.signedThisWeek).toBe(1);
    expect(k.callsToAuditBooked).toEqual({ booked: 1, calls: 2 });
    expect(k.auditToProposal).toEqual({ numerator: 2, denominator: 3, rate: 2 / 3 });
    expect(k.proposalToSigned).toEqual({ numerator: 1, denominator: 2, rate: 0.5 });
    expect(k.mrrCents).toBe(120_000);
    expect(k.cashCollectedMonthCents).toBe(60_000);
  });

  it('T1-F-B3 L14 Today data carries the KPIs for admins', async () => {
    const data = await getTodayData({ userId: IDS.admin, role: 'admin' }, { db, now });
    expect(data.agencyKpis).not.toBeNull();
    expect(data.agencyKpis!.mrrCents).toBe(120_000);
  });
});
