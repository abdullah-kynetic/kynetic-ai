import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { withTenant } from '@/server/tenancy';
import { bookingReport, type BookingQuery } from '@/server/booking-analytics';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-2-09: the grouped booking report on a fixed June 2031 fixture in tenant A, whose timezone
// is America/Los_Angeles (UTC-7 in June). Nothing else in the fixtures is dated 2031.

let tdb: TestDatabase;
let db: Db;
let resource: string;
let service: string;
let slot = 0;
let leads = 0;
const sys = (tenantId: string) => ({ tenantId, role: 'system' as const });
const JUNE: BookingQuery = { from: '2031-06-01', to: '2031-06-30', groupBy: 'source' };
const report = (q: Partial<BookingQuery> = {}, tenantId: string = IDS.tenantA) =>
  withTenant(sys(tenantId), (tx) => bookingReport(tx, { ...JUNE, ...q }), { db });
const rowOf = (r: Awaited<ReturnType<typeof report>>, key: string) =>
  r.rows.find((x) => x.key === key);

async function lead(source: string | null, createdAt: string) {
  const phone = `+15555557${String(leads++).padStart(3, '0')}`;
  const [c] =
    await tdb.admin`insert into contacts (tenant_id, first_name, source, phones, emails, created_at)
    values (${IDS.tenantA}, 'Metrics lead', ${source}, ${[phone]}, ${[]}, ${createdAt}) returning id`;
  return c!.id as string;
}
async function appointment(
  contactId: string | null,
  status: string,
  createdAt = '2031-06-02T12:00:00Z'
) {
  slot += 1;
  const startsAt = new Date(Date.UTC(2031, 5, 10, 0) + slot * 3_600_000);
  await tdb.admin`insert into appointments (tenant_id, resource_id, service_id, contact_id, starts_at, ends_at,
      booked_by, status, created_at, updated_at)
    values (${IDS.tenantA}, ${resource}, ${service}, ${contactId}, ${startsAt},
      ${new Date(startsAt.getTime() + 1_800_000)}, 'user', ${status}, ${createdAt}, ${createdAt})`;
}
async function touch(contactId: string, kind: 'message' | 'call', direction: string, at: string) {
  if (kind === 'message')
    await tdb.admin`insert into messages (tenant_id, contact_id, channel, direction, actor_type, from_address,
      to_address, body, status, created_at)
      values (${IDS.tenantA}, ${contactId}, 'sms', ${direction}, 'automation', '+15555550100', '+15555550101',
      'hi', ${direction === 'inbound' ? 'received' : 'sent'}, ${at})`;
  else
    await tdb.admin`insert into calls (tenant_id, contact_id, provider, provider_call_id, direction, started_at)
      values (${IDS.tenantA}, ${contactId}, 'fake', ${'bm-' + contactId}, ${direction}, ${at})`;
}

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
  [{ id: resource }] = (await tdb.admin`insert into resources (tenant_id, name)
    values (${IDS.tenantA}, 'Metrics crew') returning id`) as unknown as [{ id: string }];
  [{ id: service }] =
    (await tdb.admin`insert into services (tenant_id, slug, name, duration_minutes,
      min_notice_minutes, slot_step_minutes)
    values (${IDS.tenantA}, 'metrics-visit', 'Metrics visit', 30, 0, 30) returning id`) as unknown as [
      { id: string }
    ];

  // google: six leads, three booked within 30 days (completed, completed, no-show).
  const google = [];
  for (let i = 0; i < 6; i++) google.push(await lead('google', `2031-06-0${i + 2}T18:00:00Z`));
  await appointment(google[0]!, 'completed', '2031-06-03T18:00:00Z');
  await appointment(google[1]!, 'completed', '2031-06-04T18:00:00Z');
  await appointment(google[2]!, 'no_show', '2031-06-05T18:00:00Z');
  // Appointments with no lead in the range: two completed, plus scheduled and cancelled ones.
  await appointment(null, 'completed');
  await appointment(null, 'completed');
  for (let i = 0; i < 3; i++) await appointment(null, 'scheduled');
  for (let i = 0; i < 2; i++) await appointment(null, 'cancelled');

  // Missing sources: null, empty and blank.
  await lead(null, '2031-06-10T18:00:00Z');
  await lead('', '2031-06-11T18:00:00Z');
  await lead('   ', '2031-06-12T18:00:00Z');

  // A small group.
  await lead('referral', '2031-06-13T18:00:00Z');
  await lead('referral', '2031-06-14T18:00:00Z');

  // Time to first contact: x hears back by call after 120 s; y only ever wrote in.
  const x = await lead('ttfc', '2031-06-15T18:00:00Z');
  await touch(x, 'message', 'inbound', '2031-06-15T18:00:10Z');
  await touch(x, 'call', 'outbound', '2031-06-15T18:02:00Z');
  await touch(x, 'message', 'outbound', '2031-06-15T18:05:00Z');
  const y = await lead('ttfc', '2031-06-16T18:00:00Z');
  await touch(y, 'message', 'inbound', '2031-06-16T18:00:05Z');

  // Timezone edges: June 30 at 20:00 local is in; May 31 at 22:00 local is out.
  await lead('tz-edge', '2031-07-01T03:00:00Z');
  await lead('tz-edge', '2031-06-01T05:00:00Z');
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

describe('SPEC-2-09 booking report', () => {
  it('SPEC-2-09-A2 a missing or blank source is grouped as Unknown, not dropped', async () => {
    const r = await report();
    expect(rowOf(r, 'Unknown')).toMatchObject({ contacts: 3, booked: 0 });
    expect(r.rows.some((x) => x.key === '' || x.key.trim() !== x.key)).toBe(false);
    expect(r.rows.reduce((s, x) => s + x.contacts, 0)).toBe(r.total.contacts);
    expect(r.total.contacts).toBe(14);
    expect(rowOf(r, 'google')).toMatchObject({ contacts: 6, booked: 3, bookedRate: 50 });
    // Tenant B's report for the same range sees none of tenant A's leads.
    expect((await report({}, IDS.tenantB)).total.contacts).toBe(0);
  });

  it('SPEC-2-09-A3 scheduled and cancelled appointments are left out of the no-show rate', async () => {
    const r = await report({ groupBy: 'service' });
    expect(r.total).toMatchObject({ appointments: 5, noShows: 1, noShowRate: 20 });
    expect(rowOf(r, 'Metrics visit')).toMatchObject({ appointments: 5, noShows: 1, booked: 3 });
  });

  it('SPEC-2-09-A4 the range is read as local dates in the tenant timezone', async () => {
    const r = await report();
    expect(r.timezone).toBe('America/Los_Angeles');
    expect(rowOf(r, 'tz-edge')?.contacts).toBe(1);
    const july = await report({ from: '2031-07-01', to: '2031-07-31' });
    expect(july.total.contacts).toBe(0);
    const may = await report({ from: '2031-05-31', to: '2031-05-31' });
    expect(rowOf(may, 'tz-edge')?.contacts).toBe(1);
  });

  it('SPEC-2-09-A5 a group under 5 contacts is flagged and shows no percentage', async () => {
    const r = await report();
    expect(rowOf(r, 'referral')).toMatchObject({
      contacts: 2,
      smallSample: true,
      bookedRate: null
    });
    expect(rowOf(r, 'google')).toMatchObject({ smallSample: false, bookedRate: 50 });
    expect(r.total.smallSample).toBe(false);
  });

  it('SPEC-2-09-A6 time to first contact uses the first outbound touch and skips inbound-only leads', async () => {
    const r = await report();
    const row = rowOf(r, 'ttfc')!;
    expect(row.contacts).toBe(2);
    expect(row.ttfcMedianSec).toBe(120);
    expect(row.ttfcP90Sec).toBe(120);
    expect(r.total.ttfcMedianSec).toBe(120);
  });
});
