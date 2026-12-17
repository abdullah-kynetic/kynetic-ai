import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  applyLinkAction,
  createBookingLink,
  getLinkView,
  linkSlots,
  rescheduleByLink
} from '@/server/appointments';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import { withTenant } from '@/server/tenancy';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-2-03 manage page writes: the customer moves or cancels from the /b/<token> link. The engine
// decides which times are open; the link only ever touches its own appointment.
const MON = '2026-10-26'; // a Monday
const at = (hhmm: string) => new Date(`${MON}T${hhmm}:00Z`);
const NOW = at('07:00');
const sys = { tenantId: IDS.tenantA, role: 'system' as const };
let tdb: TestDatabase;
let db: Db;
let service: string;
let resource: string;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  const w = { open: '09:00', close: '17:00' };
  await tdb.admin`update tenants set business_hours = ${tdb.admin.json({ mon: [w] })}, timezone = 'UTC'`;
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  resetEnvCacheForTests();
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  const [r] =
    await tdb.admin`insert into resources (tenant_id, name) values (${IDS.tenantA}, 'Link room') returning id`;
  resource = r!.id;
  const [s] =
    await tdb.admin`insert into services (tenant_id, slug, name, duration_minutes, min_notice_minutes, slot_step_minutes, public)
    values (${IDS.tenantA}, 'link-visit', 'Estimate visit', 60, 0, 60, true) returning id`;
  service = s!.id;
  await tdb.admin`insert into service_resources (tenant_id, service_id, resource_id) values (${IDS.tenantA}, ${service}, ${resource})`;
}, 120_000);
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});
beforeEach(async () => {
  await tdb.admin`delete from booking_links`;
  await tdb.admin`delete from appointments`;
});

async function booked(hhmm = '10:00') {
  const [c] =
    await tdb.admin`insert into contacts (tenant_id, first_name, primary_email, timezone) values (${IDS.tenantA}, 'Linda', 'linda@example.test', 'UTC') returning id`;
  const start = at(hhmm);
  const [a] =
    await tdb.admin`insert into appointments (tenant_id, resource_id, service_id, contact_id, starts_at, ends_at, booked_by)
    values (${IDS.tenantA}, ${resource}, ${service}, ${c!.id}, ${start}, ${new Date(start.getTime() + 3600_000)}, 'alex') returning id`;
  const token = await withTenant(
    sys,
    (tx) =>
      createBookingLink(tx, {
        appointmentId: a!.id,
        purpose: 'manage',
        expiresAt: new Date('2026-12-31T00:00:00Z')
      }),
    { db }
  );
  return { id: a!.id as string, token };
}
const row = async (id: string) =>
  (await tdb.admin`select status, starts_at from appointments where id = ${id}`)[0]!;

describe('manage link reschedule and cancel (SPEC-2-03)', () => {
  it('SPEC-2-03-A6 the manage view shows the business zone and offers only engine times', async () => {
    const { token } = await booked('10:00');
    const view = await getLinkView(token, { db, now: NOW });
    expect(view).toMatchObject({
      status: 'scheduled',
      timezone: 'UTC',
      serviceName: 'Estimate visit',
      canChange: true,
      canReschedule: true
    });
    const slots = await linkSlots(token, { db, now: NOW });
    expect(slots).toContain(at('13:00').toISOString());
    expect(slots).not.toContain(at('10:00').toISOString()); // its own time
    expect(slots).not.toContain(at('18:00').toISOString()); // after hours
  });

  it('SPEC-2-03-A6 a manage link moves the appointment to an offered time; other times are refused', async () => {
    const { id, token } = await booked('10:00');
    // asking for the time it already has changes nothing
    await rescheduleByLink(token, at('10:00'), { db, now: NOW });
    expect(new Date((await row(id)).starts_at).toISOString()).toBe(at('10:00').toISOString());
    // a time the engine does not offer (outside hours) is refused and nothing moves
    await expect(rescheduleByLink(token, at('18:00'), { db, now: NOW })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'slot_taken'
    });
    // a time another booking holds is refused too
    const other = await booked('14:00');
    await expect(rescheduleByLink(token, at('14:00'), { db, now: NOW })).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    expect(new Date((await row(other.id)).starts_at).toISOString()).toBe(at('14:00').toISOString());
    const moved = await rescheduleByLink(token, at('13:00'), { db, now: NOW });
    expect(moved.startsAt).toBe(at('13:00').toISOString());
    const after = await row(id);
    expect(after.status).toBe('scheduled');
    expect(new Date(after.starts_at).toISOString()).toBe(at('13:00').toISOString());
  });

  it('SPEC-2-03-A6 a link cannot cancel or move an appointment that has passed', async () => {
    const { id, token } = await booked('10:00');
    const later = at('12:00');
    expect(await getLinkView(token, { db, now: later })).toMatchObject({ canChange: false });
    await expect(applyLinkAction(token, 'cancel', { db, now: later })).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    await expect(rescheduleByLink(token, at('15:00'), { db, now: later })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    expect((await row(id)).status).toBe('scheduled');
  });
});
