import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { processDueReminders } from '@/server/appointments';
import { listServiceSlots } from '@/server/appointments/scheduling';
import { loadPublicPage, publicSlots, submitBooking } from '@/server/booking-public';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import {
  FakeExternalCalendarProvider,
  pullConnection,
  saveCalendarConnection
} from '@/server/external-calendar';
import { stopJobs } from '@/server/jobs';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-2-11 booking page: consent before any message (A5) and staff Google busy time on the page
// (A8). Tenant A stands in for Kynetic's own workspace. Providers are fakes; nothing leaves the
// process. Synthetic data only.
let tdb: TestDatabase;
let db: Db;
let workerDb: Db;
let audit: string;
let slug: string;
const NOW = new Date('2030-03-01T00:00:00Z');
const SEND_AT = new Date('2030-03-01T15:00:00Z'); // 15:00 UTC, inside every contact window
const at = (hhmm: string) => new Date(`2030-03-04T${hhmm}:00.000Z`);
const TOKEN = 'ya29.synthetic-access-token-never-real';
let n = 0;
const meta = () => ({ ip: `198.51.100.${(n++ % 200) + 1}`, userAgent: 'vitest' });
const booking = (over: Record<string, unknown>) => ({
  tenantSlug: slug,
  serviceId: audit,
  idempotencyKey: `consent-${n++}-abcdefghij`,
  name: 'Pat Prospect',
  answers: {},
  smsConsent: false,
  ...over
});

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  const w = { open: '09:00', close: '17:00' };
  await tdb.admin`update tenants set business_hours = ${tdb.admin.json({ mon: [w] })}, timezone = 'UTC', status = 'active'`;
  db = createDb(tdb.app);
  workerDb = createDb(tdb.worker);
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
  const [a] = await tdb.admin`select id from services where tenant_id = ${IDS.tenantA} limit 1`;
  audit = a!.id;
  await tdb.admin`update services set public = true, min_notice_minutes = 0, slot_step_minutes = 60 where id = ${audit}`;
  slug = (await tdb.admin`select slug from tenants where id = ${IDS.tenantA}`)[0]!.slug;
  await tdb.admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose, a2p_status)
    values (${IDS.tenantA}, '+15555550100', 'twilio', 'PNconsent', 'sms', 'approved')`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, level)
    values (${IDS.tenantA}, 'crm', true, 'lite') on conflict do nothing`;
}, 120_000);
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});
beforeEach(async () => {
  await tdb.admin`delete from booking_submissions`;
  await tdb.admin`delete from rate_limits`;
  await tdb.admin`delete from appointment_reminders`;
  await tdb.admin`delete from appointments`;
  await tdb.admin`delete from external_calendar_connections`;
});

/** The page books, then any confirmation due for it runs through the real gate with fake providers. */
async function bookAndRemind(over: Record<string, unknown>) {
  const r = await submitBooking(booking(over), meta(), { db, now: NOW });
  expect(r).toMatchObject({ ok: true, status: 'booked' });
  const [appt] = await tdb.admin`select id, contact_id from appointments
    where tenant_id = ${IDS.tenantA} and starts_at = ${over.startsAt as Date}`;
  const [{ count }] = await tdb.admin`select count(*)::int as count from appointment_reminders
    where appointment_id = ${appt!.id}`;
  if (count === 0)
    await tdb.admin`insert into appointment_reminders (tenant_id, appointment_id, kind, due_at)
      values (${IDS.tenantA}, ${appt!.id}, 'confirmation', ${new Date(SEND_AT.getTime() - 60_000)})`;
  else
    await tdb.admin`update appointment_reminders set due_at = ${new Date(SEND_AT.getTime() - 60_000)}
      where appointment_id = ${appt!.id}`;
  const sms = new FakeSmsProvider();
  const email = new FakeEmailProvider();
  await processDueReminders(IDS.tenantA, SEND_AT, {
    db,
    enabled: true,
    smsProvider: sms,
    emailProvider: email,
    gate: { outboundEnabled: true },
    baseUrl: 'https://portal.example.test'
  });
  return { sms, email, appointmentId: appt!.id as string, contactId: appt!.contact_id as string };
}

describe('SPEC-2-11 booking page consent and busy time', () => {
  it('SPEC-2-11-A5 an unticked consent box means no text and no email goes out', async () => {
    const { sms, email, appointmentId, contactId } = await bookAndRemind({
      startsAt: at('13:00'),
      phone: '(555) 010-0301',
      smsConsent: false
    });
    expect(sms.sent).toHaveLength(0);
    expect(email.sent).toHaveLength(0);
    const rows =
      await tdb.admin`select status from appointment_reminders where appointment_id = ${appointmentId}`;
    expect(rows.every((r) => r.status !== 'sent')).toBe(true);
    const [{ consents }] = await tdb.admin`select count(*)::int as consents from consents
      where contact_id = ${contactId} and revoked_at is null`;
    expect(consents).toBe(0);
    const [{ sent }] = await tdb.admin`select count(*)::int as sent from messages
      where contact_id = ${contactId} and direction = 'outbound'`;
    expect(sent).toBe(0);
  });

  it('SPEC-2-11-A5 a ticked box records consent and only then may the confirmation text go', async () => {
    const { sms, contactId } = await bookAndRemind({
      startsAt: at('14:00'),
      phone: '(555) 010-0302',
      smsConsent: true
    });
    const [{ consents }] = await tdb.admin`select count(*)::int as consents from consents
      where contact_id = ${contactId} and channel = 'sms' and revoked_at is null`;
    expect(consents).toBe(1);
    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0]!.toE164).toBe('+15550100302');
  });

  it('SPEC-2-11-A8 Google busy time blocks the slot on the booking page while the connection is active', async () => {
    const page = (await loadPublicPage({ slug }, { db }))!;
    const day = { from: at('00:00'), to: new Date('2030-03-05T00:00:00Z') };
    const open = () =>
      publicSlots(page, audit, day.from, day.to, { db, now: NOW }).then((s) =>
        s.map((x) => x.slice(11, 16))
      );
    expect(await open()).toContain('13:00');
    // Every resource that could take the 13:00 slot gets a calendar that is busy 13:00 to 14:00.
    const offered = await listServiceSlots(
      { tenantId: IDS.tenantA, role: 'system' },
      { serviceId: audit, ...day },
      { db, now: NOW }
    );
    const resources = [
      ...new Set(
        offered
          .filter((s) => s.startsAt.getTime() === at('13:00').getTime())
          .map((s) => s.resourceId)
      )
    ];
    expect(resources.length).toBeGreaterThan(0);
    const cal = new FakeExternalCalendarProvider();
    cal.expectedToken = TOKEN;
    const ids: string[] = [];
    for (const [i, resourceId] of resources.entries()) {
      const { id } = await saveCalendarConnection(
        IDS.tenantA,
        {
          userId: IDS.ownerA,
          resourceId,
          calendarId: `audit-staff${i}@example.test`,
          accountEmail: `audit-staff${i}@example.test`,
          token: TOKEN
        },
        { db: workerDb }
      );
      cal.add(`audit-staff${i}@example.test`, {
        externalEventId: `busy-${i}`,
        startsAt: at('13:00'),
        endsAt: at('14:00')
      });
      expect(
        await pullConnection(IDS.tenantA, id, { provider: cal, db: workerDb, now: NOW })
      ).toMatchObject({
        status: 'synced'
      });
      ids.push(id);
    }
    const blocked = await open();
    expect(blocked).not.toContain('13:00');
    expect(blocked).toContain('15:00');
    expect(
      await submitBooking(booking({ startsAt: at('13:00'), phone: '(555) 010-0303' }), meta(), {
        db,
        now: NOW
      })
    ).toMatchObject({ ok: false, status: 'slot_taken' });
    // A paused connection no longer blocks anything.
    for (const id of ids)
      await tdb.admin`update external_calendar_connections set status = 'paused' where id = ${id}`;
    expect(await open()).toContain('13:00');
  });
});
