import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import { loadPublicPage, publicSlots, submitBooking } from '@/server/booking-public';
import { POST as bookRoute } from '@/app/api/public/booking/book/route';
import { GET as slotsRoute } from '@/app/api/public/booking/slots/route';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-2-02 acceptance: the public booking page backend (resolver, slots, submit, isolation).
let tdb: TestDatabase;
let db: Db;
let svcA: string;
let svcB: string;
let slugA: string;
let slugB: string;
const NOW = new Date('2030-03-01T00:00:00Z');
const MON = '2030-03-04';
const at = (hhmm: string) => new Date(`${MON}T${hhmm}:00.000Z`);
let n = 0;
const meta = () => ({ ip: `203.0.113.${(n++ % 200) + 1}`, userAgent: 'vitest' });
const key = () => `key-${Date.now()}-${n++}-abcdefgh`;
const base = (over: Record<string, unknown> = {}) => ({
  tenantSlug: slugA,
  serviceId: svcA,
  startsAt: at('10:00'),
  idempotencyKey: key(),
  name: 'Pat Example',
  phone: '(555) 010-0142',
  answers: {},
  smsConsent: false,
  ...over
});
const setFlag = (on: boolean) => {
  process.env.BOOKING_PUBLIC_ENABLED = on ? 'true' : 'false';
  resetEnvCacheForTests();
};
const counts = async () => {
  const [a] =
    await tdb.admin`select count(*)::int n from appointments where tenant_id = ${IDS.tenantA} and status <> 'cancelled'`;
  const [c] =
    await tdb.admin`select count(*)::int n from contacts where tenant_id = ${IDS.tenantA} and source = 'booking_page'`;
  return { appts: a.n as number, contacts: c.n as number };
};

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  const w = { open: '09:00', close: '17:00' };
  await tdb.admin`update tenants set business_hours = ${tdb.admin.json({ mon: [w], tue: [w] })}, timezone = 'UTC', status = 'active'`;
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  await tdb.admin`update services set public = true, min_notice_minutes = 0, slot_step_minutes = 30`;
  const [a] = await tdb.admin`select id from services where tenant_id = ${IDS.tenantA}`;
  const [b] = await tdb.admin`select id from services where tenant_id = ${IDS.tenantB}`;
  svcA = a.id;
  svcB = b.id;
  slugA = (await tdb.admin`select slug from tenants where id = ${IDS.tenantA}`)[0]!.slug;
  slugB = (await tdb.admin`select slug from tenants where id = ${IDS.tenantB}`)[0]!.slug;
  setFlag(true);
}, 120_000);
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});
beforeEach(async () => {
  setFlag(true);
  await tdb.admin`delete from booking_submissions`;
  await tdb.admin`delete from rate_limits`;
  await tdb.admin`delete from appointments`;
  await tdb.admin`delete from consents where source = 'booking_page'`;
  await tdb.admin`delete from contacts where source = 'booking_page'`;
});

describe('public booking page (SPEC-2-02)', () => {
  it('SPEC-2-02-A1 and I1 the page for tenant A never lists tenant B services', async () => {
    const page = await loadPublicPage({ slug: slugA }, { db });
    expect(page?.services.map((s) => s.id)).toEqual([svcA]);
    // a forged service id from tenant B is not offered by A's page
    await expect(
      publicSlots(page!, svcB, NOW, at('23:00'), { db, now: NOW })
    ).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    const r = await submitBooking(base({ serviceId: svcB }), meta(), { db, now: NOW }).catch(
      (e) => e
    );
    expect(r.code).toBe('NOT_FOUND');
    expect(await counts()).toEqual({ appts: 0, contacts: 0 });
  });

  it('SPEC-2-02-A2 a submit creates one contact and one appointment', async () => {
    const r = await submitBooking(base(), meta(), { db, now: NOW });
    expect(r).toMatchObject({ ok: true, status: 'booked' });
    expect(await counts()).toEqual({ appts: 1, contacts: 1 });
    const [row] =
      await tdb.admin`select source, service_id from appointments where tenant_id = ${IDS.tenantA}`;
    expect(row).toMatchObject({ source: 'public_page', service_id: svcA });
  });

  it('SPEC-2-02-A3 the same idempotency key twice books once', async () => {
    const body = base();
    await submitBooking(body, meta(), { db, now: NOW });
    const again = await submitBooking(body, meta(), { db, now: NOW });
    expect(again).toMatchObject({ ok: true, status: 'booked' });
    expect(await counts()).toEqual({ appts: 1, contacts: 1 });
  });

  it('SPEC-2-02-A4 a filled honeypot answers success and creates nothing', async () => {
    const r = await submitBooking(base({ website: 'http://spam.example' }), meta(), {
      db,
      now: NOW
    });
    expect(r.ok).toBe(true);
    expect(await counts()).toEqual({ appts: 0, contacts: 0 });
    const [s] = await tdb.admin`select outcome from booking_submissions`;
    expect(s.outcome).toBe('rejected_spam');
  });

  it('SPEC-2-02-A5 the 6th submit within an hour from one IP is rate limited', async () => {
    const ip = { ip: '198.51.100.9', userAgent: 'vitest' };
    for (let i = 0; i < 5; i++) await submitBooking(base({ website: 'x' }), ip, { db, now: NOW });
    await expect(submitBooking(base(), ip, { db, now: NOW })).rejects.toMatchObject({
      code: 'RATE_LIMITED'
    });
  });

  it('SPEC-2-02-A6 consent is stored only when the box is ticked', async () => {
    await submitBooking(base({ smsConsent: false }), meta(), { db, now: NOW });
    expect(
      (
        await tdb.admin`select count(*)::int n from consents where tenant_id = ${IDS.tenantA} and source = 'booking_page'`
      )[0]!.n
    ).toBe(0);
    await submitBooking(
      base({ smsConsent: true, startsAt: at('11:00'), phone: '(555) 010-0143' }),
      meta(),
      { db, now: NOW }
    );
    const rows =
      await tdb.admin`select channel, captured_text from consents where tenant_id = ${IDS.tenantA} and source = 'booking_page'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: 'sms' });
    expect(rows[0]!.captured_text).toContain('STOP');
  });

  it('SPEC-2-02-A7 a slot race returns slot_taken with next slots', async () => {
    await submitBooking(base(), meta(), { db, now: NOW });
    const r = await submitBooking(base({ phone: '(555) 010-0150' }), meta(), { db, now: NOW });
    expect(r).toMatchObject({ ok: false, status: 'slot_taken' });
    expect((r as { nextSlots: string[] }).nextSlots.length).toBeGreaterThan(0);
    expect(await counts()).toEqual({ appts: 1, contacts: 1 });
  });

  it('SPEC-2-02-A8 an inactive or non-public service cannot be booked by a forged id', async () => {
    await tdb.admin`update services set public = false where id = ${svcA}`;
    await expect(submitBooking(base(), meta(), { db, now: NOW })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    await tdb.admin`update services set public = true where id = ${svcA}`;
    expect(await counts()).toEqual({ appts: 0, contacts: 0 });
  });

  it('SPEC-2-02-A9 BOOKING_PUBLIC_ENABLED=false makes every public route 404', async () => {
    setFlag(false);
    expect(await loadPublicPage({ slug: slugA }, { db })).toBeNull();
    const origin = 'http://localhost:3000';
    const slots = await slotsRoute(
      new Request(
        `${origin}/api/public/booking/slots?t=${slugA}&service=${svcA}&from=${NOW.toISOString()}&to=${at('23:00').toISOString()}`
      )
    );
    expect(slots.status).toBe(404);
    const book = await bookRoute(
      new Request(`${origin}/api/public/booking/book`, {
        method: 'POST',
        body: JSON.stringify(base())
      })
    );
    expect(book.status).toBe(404);
  });

  it('SPEC-2-02 invalid input returns field errors and creates nothing', async () => {
    const r = await submitBooking(base({ phone: '123', email: undefined }), meta(), {
      db,
      now: NOW
    });
    expect(r).toMatchObject({ ok: false, status: 'invalid' });
    expect(await counts()).toEqual({ appts: 0, contacts: 0 });
  });

  it('SPEC-2-02-I2 the slot list holds start times only', async () => {
    const page = await loadPublicPage({ slug: slugA }, { db });
    const slots = await publicSlots(page!, svcA, NOW, at('23:00'), { db, now: NOW });
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.every((s) => typeof s === 'string')).toBe(true);
  });

  it('SPEC-2-02-I3 the page resolver answers nothing for a suspended business and the same for unknown', async () => {
    await tdb.admin`update tenants set status = 'suspended' where id = ${IDS.tenantB}`;
    expect(await loadPublicPage({ slug: slugB }, { db })).toBeNull();
    expect(await loadPublicPage({ slug: 'no-such-business' }, { db })).toBeNull();
    await tdb.admin`update tenants set status = 'active' where id = ${IDS.tenantB}`;
  });
});
