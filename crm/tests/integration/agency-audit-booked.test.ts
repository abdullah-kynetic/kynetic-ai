import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAgencyLead } from '@/server/agency';
import { handleAuditBooked } from '@/server/agency/audit-booked';
import { createAgencyCloseLink, listUpcomingAuditCalls } from '@/server/agency/close-call';
import { loadAgencyKpis } from '@/server/agency/today-kpis-load';
import { processDueReminders } from '@/server/appointments';
import { resetEnvCacheForTests } from '@/server/env';
import { setupAgency, agencyAdmin } from '../helpers/agency';
import { IDS } from '../helpers/fixtures';
import type { Db } from '@/server/db/client';

// SPEC-2-11 agency wiring. Synthetic data only.
let agency: Awaited<ReturnType<typeof setupAgency>>;
let db: Db;
let auditSvc: string;
let closeSvc: string;
let resource: string;
const NOW = new Date('2030-03-01T18:00:00Z');
let n = 0;

beforeAll(async () => {
  agency = await setupAgency();
  db = agency.db;
  resetEnvCacheForTests();
  const t = agency.test.admin;
  const [r] =
    await t`insert into resources (tenant_id, name, user_id) values (${agency.tenantId}, ${'audit-room'}, ${IDS.admin}) returning id`;
  resource = r!.id;
  const [a] =
    await t`insert into services (tenant_id, slug, name, duration_minutes, public) values (${agency.tenantId}, 'audit', 'AI audit call', 30, true) returning id`;
  auditSvc = a!.id;
  const [c] =
    await t`insert into services (tenant_id, slug, name, duration_minutes, public) values (${agency.tenantId}, 'close', 'Scope and close call', 60, false) returning id`;
  closeSvc = c!.id;
});
afterAll(async () => {
  await agency?.close();
});

async function lead(name: string) {
  n += 1;
  return createAgencyLead(
    agencyAdmin,
    {
      firstName: name,
      email: `${name.toLowerCase().replaceAll(' ', '-')}@example.test`,
      direction: 'inbound',
      channel: 'booking',
      phone: `+120255501${String(10 + n).padStart(2, '0')}`,
      state: 'CA'
    },
    { db }
  );
}
async function appt(contactId: string, service = auditSvc, start = '2030-03-04T17:00:00Z') {
  n += 1;
  const startsAt = new Date(new Date(start).getTime() + n * 3600_000 * 24);
  const [a] = await agency.test
    .admin`insert into appointments (tenant_id, resource_id, service_id, contact_id, starts_at, ends_at, booked_by, source, created_at, updated_at)
    values (${agency.tenantId}, ${resource}, ${service}, ${contactId}, ${startsAt}, ${new Date(startsAt.getTime() + 1800_000)}, 'automation', 'public_page', ${new Date(NOW.getTime() - 60_000)}, ${new Date(NOW.getTime() - 60_000)}) returning id`;
  return a!.id as string;
}
const stageOf = async (dealId: string) =>
  (
    await agency.test
      .admin`select s.name from deals d join pipeline_stages s on s.id = d.stage_id where d.id = ${dealId}`
  )[0]!.name as string;

describe('SPEC-2-11 agency wiring', () => {
  it('SPEC-2-11-A1/A2 an audit booking attaches to the prospect and moves the deal to Audit pending once', async () => {
    const l = await lead('Audit Prospect');
    expect(await stageOf(l.dealId)).toBe('New');
    const id = await appt(l.contactId);
    const first = await handleAuditBooked(agency.tenantId, id);
    expect(first).toEqual({ status: 'moved', dealId: l.dealId });
    expect(await stageOf(l.dealId)).toBe('Contacted');
    const second = await handleAuditBooked(agency.tenantId, id);
    expect(second.status).toBe('unchanged');
    const [{ count }] = await agency.test
      .admin`select count(*)::int as count from activities where deal_id = ${l.dealId} and type = 'appointment'`;
    expect(count).toBe(1);
    const [row] = await agency.test.admin`select deal_id from appointments where id = ${id}`;
    expect(row!.deal_id).toBe(l.dealId);
  });

  it('SPEC-2-11-A1 a booker with no deal gets one, in Audit pending', async () => {
    n += 1;
    const [c] = await agency.test
      .admin`insert into contacts (tenant_id, first_name, primary_phone_e164, phones, source, status)
      values (${agency.tenantId}, 'Walk In', ${`+1202555${6000 + n}`}, ${[`+1202555${6000 + n}`]}, 'booking_page', 'new') returning id`;
    const r = await handleAuditBooked(agency.tenantId, await appt(c!.id));
    expect(r.status).toBe('created');
    if (r.status === 'created') expect(await stageOf(r.dealId)).toBe('Contacted');
  });

  it('SPEC-2-11 other services and other workspaces are left alone', async () => {
    const l = await lead('Close Prospect');
    expect(await handleAuditBooked(agency.tenantId, await appt(l.contactId, closeSvc))).toEqual({
      status: 'skipped',
      reason: 'not_audit'
    });
    expect(await stageOf(l.dealId)).toBe('New');
    const a = await handleAuditBooked(
      IDS.tenantA,
      await appt(l.contactId).catch(() => IDS.tenantA)
    );
    expect(a.status).toBe('skipped');
  });

  it('SPEC-2-11-A4 no reminder is sent to a prospect on the do-not-call list', async () => {
    const l = await lead('Dnc Prospect');
    const id = await appt(l.contactId);
    await agency.test.admin`update contacts set do_not_call_at = now() where id = ${l.contactId}`;
    await agency.test
      .admin`insert into appointment_reminders (tenant_id, appointment_id, kind, due_at) values (${agency.tenantId}, ${id}, 'confirmation', ${new Date(NOW.getTime() - 60_000)})`;
    await processDueReminders(agency.tenantId, NOW, { db, enabled: true });
    const [r] = await agency.test
      .admin`select status, skip_reason from appointment_reminders where appointment_id = ${id}`;
    expect(r).toMatchObject({ status: 'skipped', skip_reason: 'dnc' });
  });

  it('SPEC-2-11-A9 the Today tile counts audit bookings, not other services or cancelled ones', async () => {
    const before = (await loadAgencyKpis(agencyAdmin, { db, now: NOW })).callsToAuditBooked.booked;
    const l = await lead('Tile Prospect');
    await appt(l.contactId);
    await appt(l.contactId, closeSvc);
    const cancelled = await appt(l.contactId);
    await agency.test.admin`update appointments set status = 'cancelled' where id = ${cancelled}`;
    const after = (await loadAgencyKpis(agencyAdmin, { db, now: NOW })).callsToAuditBooked.booked;
    expect(after - before).toBe(1);
  });

  it('SPEC-2-11 staff can create a close-call link for an audit call, and it is listed', async () => {
    const l = await lead('Link Prospect');
    const id = await appt(l.contactId, auditSvc, '2031-03-04T17:00:00Z');
    const upcoming = await listUpcomingAuditCalls(agencyAdmin, { db, now: NOW });
    expect(upcoming.map((u) => u.appointmentId)).toContain(id);
    const { url, expiresInDays } = await createAgencyCloseLink(agencyAdmin, id, { db, now: NOW });
    expect(expiresInDays).toBe(14);
    expect(url).toMatch(/\/book\/[a-z0-9-]+\/close\?l=[\w-]{20,}$/);
    const [{ count }] = await agency.test
      .admin`select count(*)::int as count from booking_links where appointment_id = ${id} and purpose = 'close'`;
    expect(count).toBe(1);
  });
});
