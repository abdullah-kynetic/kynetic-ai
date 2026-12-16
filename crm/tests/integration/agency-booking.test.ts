import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import { createCloseLink, loadPublicPage, submitBooking } from '@/server/booking-public';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-2-11 acceptance, close-link part: the scope and close call can only be booked with a link.
let tdb: TestDatabase;
let db: Db;
let audit: string;
let close: string;
let apptId: string;
let slug: string;
const NOW = new Date('2030-03-01T00:00:00Z');
const at = (hhmm: string) => new Date(`2030-03-04T${hhmm}:00.000Z`);
let n = 0;
const meta = () => ({ ip: `203.0.113.${(n++ % 200) + 1}`, userAgent: 'vitest' });
const base = (over: Record<string, unknown> = {}) => ({
  tenantSlug: slug,
  serviceId: close,
  startsAt: at('13:00'),
  idempotencyKey: `key-${n++}-abcdefghij`,
  name: 'Pat Prospect',
  phone: '(555) 010-0188',
  answers: {},
  smsConsent: false,
  ...over
});
const staff = () => ({ tenantId: IDS.tenantA, userId: IDS.ownerA, role: 'owner' as const });

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  const w = { open: '09:00', close: '17:00' };
  await tdb.admin`update tenants set business_hours = ${tdb.admin.json({ mon: [w] })}, timezone = 'UTC', status = 'active'`;
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real',
    BOOKING_PUBLIC_ENABLED: 'true'
  });
  resetEnvCacheForTests();
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  const [a] =
    await tdb.admin`select id, resource_id from (select s.id, (select id from resources r where r.tenant_id = s.tenant_id limit 1) resource_id from services s where s.tenant_id = ${IDS.tenantA}) x`;
  audit = a!.id;
  await tdb.admin`update services set public = true, min_notice_minutes = 0, slot_step_minutes = 30 where id = ${audit}`;
  const [c] =
    await tdb.admin`insert into services (tenant_id, slug, name, duration_minutes, min_notice_minutes, slot_step_minutes, public)
    values (${IDS.tenantA}, 'close', 'Scope and close call', 60, 0, 30, false) returning id`;
  close = c!.id;
  slug = (await tdb.admin`select slug from tenants where id = ${IDS.tenantA}`)[0]!.slug;
}, 120_000);
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});
beforeEach(async () => {
  await tdb.admin`delete from booking_submissions`;
  await tdb.admin`delete from rate_limits`;
  await tdb.admin`delete from appointments`;
  await tdb.admin`delete from booking_links`;
  const [r] = await tdb.admin`select id from resources where tenant_id = ${IDS.tenantA} limit 1`;
  const [ap] =
    await tdb.admin`insert into appointments (tenant_id, resource_id, starts_at, ends_at, booked_by)
    values (${IDS.tenantA}, ${r!.id}, '2030-03-04T09:00:00Z', '2030-03-04T09:30:00Z', 'user') returning id`;
  apptId = ap!.id;
});

describe('Kynetic close-call link (SPEC-2-11)', () => {
  it('SPEC-2-11-A3 the close service is not on the page and cannot be booked without a link', async () => {
    const page = await loadPublicPage({ slug }, { db });
    expect(page?.services.map((s) => s.id)).toEqual([audit]);
    await expect(submitBooking(base(), meta(), { db, now: NOW })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    await expect(
      submitBooking(base({ closeToken: 'not-a-real-token-0123456789' }), meta(), { db, now: NOW })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('SPEC-2-11-A3 a valid link opens the close service for that visitor only and books it', async () => {
    const token = await createCloseLink(
      staff(),
      { appointmentId: apptId, serviceId: close },
      { db, now: NOW }
    );
    const withLink = await loadPublicPage({ slug, closeToken: token }, { db });
    expect(withLink?.services.map((s) => s.id).sort()).toEqual([audit, close].sort());
    expect((await loadPublicPage({ slug }, { db }))?.services.map((s) => s.id)).toEqual([audit]);
    const r = await submitBooking(base({ closeToken: token }), meta(), { db, now: NOW });
    expect(r).toMatchObject({ ok: true, status: 'booked' });
    const [row] = await tdb.admin`select service_id from appointments where service_id = ${close}`;
    expect(row).toBeTruthy();
  });

  it('SPEC-2-11-A3 an expired link opens nothing', async () => {
    const token = await createCloseLink(
      staff(),
      { appointmentId: apptId, serviceId: close },
      { db, now: NOW }
    );
    await tdb.admin`update booking_links set expires_at = now() - interval '1 day'`;
    await expect(
      submitBooking(base({ closeToken: token }), meta(), { db, now: NOW })
    ).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
  });

  it('SPEC-2-11-I2 a link from another business opens nothing here', async () => {
    const token = await createCloseLink(
      staff(),
      { appointmentId: apptId, serviceId: close },
      { db, now: NOW }
    );
    await tdb.admin`update tenants set status = 'active'`;
    const slugB = (await tdb.admin`select slug from tenants where id = ${IDS.tenantB}`)[0]!.slug;
    await tdb.admin`update services set public = true where tenant_id = ${IDS.tenantB}`;
    const page = await loadPublicPage({ slug: slugB, closeToken: token }, { db });
    expect(page?.services.map((s) => s.id)).not.toContain(close);
  });

  it('SPEC-2-11 only owners, admins and managers can create a close link', async () => {
    await expect(
      createCloseLink(
        { ...staff(), role: 'staff' },
        { appointmentId: apptId, serviceId: close },
        { db }
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
