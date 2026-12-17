import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { ProviderError } from '@/server/adapters/errors';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import {
  applyLinkAction,
  getLinkView,
  planForEvent,
  processDueReminders,
  autoCloseAppointments,
  updateAppointment
} from '@/server/appointments';
import { recordConsent } from '@/server/consent';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { withTenant } from '@/server/tenancy';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-2-03, SPEC-2-06 and the manage links. Providers are fakes; nothing leaves the process.
const NOW = new Date('2026-10-26T19:00:00Z'); // 12:00 PDT
const START = new Date('2026-10-29T19:00:00Z');
const sys = { tenantId: IDS.tenantA, role: 'system' as const };
const gate = { outboundEnabled: true };
let tdb: TestDatabase;
let appDb: Db;
let n = 0;
const sms = new FakeSmsProvider();
const email = new FakeEmailProvider();
class FailingSms extends FakeSmsProvider {
  override async send(): Promise<{ providerId: string }> {
    throw new ProviderError('permanent', 'boom', 'down');
  }
}
const deps = (over: Record<string, unknown> = {}) => ({
  smsProvider: sms,
  emailProvider: email,
  gate,
  enabled: true,
  baseUrl: 'https://portal.example.test',
  ...over
});

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  appDb = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'https://portal.example.test',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32)
  });
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = appDb;
  await tdb.admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose, a2p_status)
    values (${IDS.tenantA}, '+15555550100', 'twilio', 'PNa', 'sms', 'approved')`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, level) values (${IDS.tenantA}, 'crm', true, 'lite') on conflict do nothing`;
  await tdb.admin`delete from appointments`;
}, 120_000);
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});

async function contact(smsConsent = true) {
  n += 1;
  const [c] =
    await tdb.admin`insert into contacts (tenant_id, first_name, primary_phone_e164, primary_email, timezone)
    values (${IDS.tenantA}, ${'Lead' + n}, ${`+1555555${6100 + n}`}, ${`l${n}@example.test`}, 'America/Los_Angeles') returning id`;
  for (const channel of smsConsent ? (['sms', 'email'] as const) : (['email'] as const))
    await recordConsent(
      ctx.ownerA(),
      {
        contactId: c.id,
        channel,
        source: 'form',
        capturedText: 'ok',
        capturedAt: new Date('2026-10-01')
      },
      { db: appDb }
    );
  return c.id as string;
}
async function appt(contactId: string, startsAt = START) {
  // one resource per appointment, so tests can share the same wall time without tripping the constraint
  const [r] =
    await tdb.admin`insert into resources (tenant_id, name) values (${IDS.tenantA}, ${'room-' + ++n}) returning id`;
  const [a] =
    await tdb.admin`insert into appointments (tenant_id, resource_id, contact_id, starts_at, ends_at, booked_by, created_at, updated_at)
    values (${IDS.tenantA}, ${r.id}, ${contactId}, ${startsAt}, ${new Date(startsAt.getTime() + 3600_000)}, 'alex', ${new Date(NOW.getTime() - 60_000)}, ${new Date(NOW.getTime() - 60_000)})
    returning id`;
  return a.id as string;
}
const plan = (id: string, name = 'appointment.booked', rescheduled = false) =>
  withTenant(sys, (tx) => planForEvent(tx, { name, appointmentId: id, rescheduled }, NOW));
const rows = (id: string) =>
  tdb.admin`select kind, status, skip_reason, channel, due_at from appointment_reminders where appointment_id = ${id} order by due_at, kind`;
const D1 = new Date('2026-10-28T19:05:00Z'); // just after the 24 h reminder is due
beforeEach(async () => {
  await tdb.admin`delete from appointment_reminders`;
});
const reset = () => {
  sms.sent.length = 0;
  email.sent.length = 0;
};

describe('reminders (SPEC-2-03)', () => {
  it('SPEC-2-03-A3 a duplicate booked event plans once', async () => {
    const id = await appt(await contact());
    await plan(id);
    await plan(id);
    const r = await rows(id);
    expect(r.map((x) => x.kind).sort()).toEqual(['confirmation', 'reminder', 'reminder']);
  });

  it('SPEC-2-03-A1 a reminder for a cancelled appointment sends nothing', async () => {
    reset();
    const id = await appt(await contact());
    await plan(id);
    await tdb.admin`update appointments set status = 'cancelled' where id = ${id}`;
    await processDueReminders(IDS.tenantA, D1, deps());
    const r = await rows(id);
    expect(r.every((x) => x.status !== 'sent')).toBe(true);
    expect(r.find((x) => x.kind === 'reminder')).toMatchObject({
      status: 'skipped',
      skip_reason: 'not_scheduled'
    });
    expect(sms.sent.filter((s) => s.toE164)).toHaveLength(0);
  });

  it('SPEC-2-03-A2 rescheduling replaces pending rows; the old time sends nothing', async () => {
    reset();
    const id = await appt(await contact());
    await plan(id);
    const later = new Date(START.getTime() + 86_400_000);
    await tdb.admin`update appointments set starts_at = ${later}, ends_at = ${new Date(later.getTime() + 3600_000)}, updated_at = ${NOW} where id = ${id}`;
    await plan(id, 'appointment.updated', true);
    const r = await rows(id);
    expect(r.filter((x) => x.kind === 'reminder' && x.status === 'pending')).toHaveLength(2);
    expect(r.filter((x) => x.kind === 'reminder' && x.status === 'cancelled')).toHaveLength(2);
    expect(r.some((x) => x.kind === 'rescheduled')).toBe(true);
    await processDueReminders(IDS.tenantA, D1, deps());
    // D1 is only due for the *old* 24 h reminder, which was cancelled
    expect(
      (await rows(id)).filter((x) => x.kind === 'reminder' && x.status === 'sent')
    ).toHaveLength(0);
  });

  it('SPEC-2-03-A4 a stale reminder is skipped', async () => {
    reset();
    const id = await appt(await contact());
    await plan(id);
    await processDueReminders(IDS.tenantA, new Date('2026-10-28T19:40:00Z'), deps());
    expect((await rows(id)).find((x) => x.kind === 'reminder')).toMatchObject({
      status: 'skipped',
      skip_reason: 'stale'
    });
  });

  it('a due reminder sends one text and is not sent twice', async () => {
    reset();
    const id = await appt(await contact());
    await plan(id);
    await processDueReminders(IDS.tenantA, D1, deps());
    await processDueReminders(IDS.tenantA, D1, deps());
    const sent = (await rows(id)).filter((x) => x.status === 'sent');
    expect(sent.map((x) => x.kind).sort()).toEqual(['confirmation', 'reminder']);
    expect(sms.sent.some((s) => /Estimate|appointment/.test(s.body))).toBe(true);
    expect(sms.sent.every((s) => !/\{[a-z_]+\}/.test(s.body))).toBe(true);
  });

  it('SPEC-2-03-A5 text without consent is refused by the gate and email goes instead', async () => {
    reset();
    const id = await appt(await contact(false));
    await plan(id);
    await processDueReminders(IDS.tenantA, D1, deps());
    expect(sms.sent).toHaveLength(0);
    expect(email.sent.length).toBeGreaterThan(0);
    expect((await rows(id)).find((x) => x.kind === 'reminder')).toMatchObject({
      status: 'sent',
      channel: 'email'
    });
  });

  it('SPEC-2-03-A8 BOOKING_REMINDERS_ENABLED=false writes only skipped rows and calls no adapter', async () => {
    reset();
    const id = await appt(await contact());
    await plan(id);
    await processDueReminders(IDS.tenantA, D1, deps({ enabled: false }));
    const r = await rows(id);
    expect(
      r.filter((x) => x.status === 'skipped' && x.skip_reason === 'disabled').length
    ).toBeGreaterThan(0);
    expect(r.some((x) => x.status === 'sent')).toBe(false);
    expect(sms.sent).toHaveLength(0);
    expect(email.sent).toHaveLength(0);
  });

  it('SPEC-2-03-A10 a permanent SMS provider failure falls back to email once', async () => {
    reset();
    const id = await appt(await contact());
    await plan(id);
    await processDueReminders(IDS.tenantA, D1, deps({ smsProvider: new FailingSms() }));
    expect((await rows(id)).find((x) => x.kind === 'reminder')).toMatchObject({
      status: 'sent',
      channel: 'email'
    });
    expect(email.sent.length).toBe(2); // confirmation and reminder
  });
});

describe('booking links (SPEC-2-03-A6, A7)', () => {
  async function linkFor() {
    reset();
    const id = await appt(await contact());
    await plan(id);
    await processDueReminders(IDS.tenantA, D1, deps());
    const body = sms.sent.map((s) => s.body).find((b) => b.includes('/b/'))!;
    return { id, token: body.match(/\/b\/([A-Za-z0-9_-]+)/)![1] };
  }
  it('SPEC-2-03-A6 viewing changes nothing; the POST cancels; a second POST is a success view', async () => {
    const { id, token } = await linkFor();
    const view = await getLinkView(token, { db: appDb, now: NOW });
    expect(view).toMatchObject({ status: 'scheduled', purpose: 'manage' });
    expect((await tdb.admin`select status from appointments where id = ${id}`)[0].status).toBe(
      'scheduled'
    );
    expect(
      (
        await tdb.admin`select use_count from booking_links where appointment_id = ${id} order by created_at limit 1`
      )[0].use_count
    ).toBe(0);
    const done = await applyLinkAction(token, 'cancel', { db: appDb, now: NOW });
    expect(done.status).toBe('cancelled');
    const again = await applyLinkAction(token, 'cancel', { db: appDb, now: NOW });
    expect(again.status).toBe('cancelled');
    expect((await tdb.admin`select status from appointments where id = ${id}`)[0].status).toBe(
      'cancelled'
    );
  });
  it('SPEC-2-03-A7 expired, revoked and unknown tokens look the same (no view, no hint)', async () => {
    const { id, token } = await linkFor();
    expect(await getLinkView('nope-' + token, { db: appDb, now: NOW })).toBeNull();
    await tdb.admin`update booking_links set revoked_at = now() where appointment_id = ${id}`;
    expect(await getLinkView(token, { db: appDb, now: NOW })).toBeNull();
    const t2 = (await linkFor()).token;
    await tdb.admin`update booking_links set expires_at = ${new Date(NOW.getTime() - 60_000)}`;
    expect(await getLinkView(t2, { db: appDb, now: NOW })).toBeNull();
    await expect(applyLinkAction(t2, 'cancel', { db: appDb, now: NOW })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
  });
  it('SPEC-2-03-I4 a token reveals only its own appointment', async () => {
    const { token } = await linkFor();
    const view = await getLinkView(token, { db: appDb, now: NOW });
    // Only this appointment's own fields and the business's public contact details; never a contact id,
    // a name, another appointment or a tenant id.
    expect(Object.keys(view!).sort()).toEqual([
      'businessName',
      'canChange',
      'canReschedule',
      'endsAt',
      'logoUrl',
      'phone',
      'purpose',
      'serviceName',
      'serviceSlug',
      'startsAt',
      'status',
      'timezone'
    ]);
  });
});

describe('no-show follow-up (SPEC-2-06)', () => {
  const PAST = new Date('2026-10-26T15:00:00Z'); // 08:00 PDT same day, already over by NOW
  const enableRebook =
    () => tdb.admin`insert into booking_followup_settings (tenant_id, rebook_enabled, rebook_delay_minutes)
    values (${IDS.tenantA}, true, 60) on conflict (tenant_id) do update set rebook_enabled = true`;
  const disableRebook = () =>
    tdb.admin`delete from booking_followup_settings where tenant_id = ${IDS.tenantA}`;
  // The status trigger stamps the database clock; pin it to the frozen test clock.
  const markNoShow = async (id: string) => {
    await updateAppointment(sys, id, { status: 'no_show' }, { db: appDb, now: NOW });
    await tdb.admin`update appointments set status_changed_at = ${NOW} where id = ${id}`;
  };

  it('SPEC-2-06-A4 a future appointment cannot be marked no-show', async () => {
    const id = await appt(await contact());
    await expect(markNoShow(id)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
  it('SPEC-2-06-A1/A2 marking plans exactly one rebook message when enabled, none when disabled', async () => {
    await disableRebook();
    const off = await appt(await contact(), PAST);
    await markNoShow(off);
    await plan(off, 'appointment.updated');
    expect((await rows(off)).filter((x) => x.kind === 'no_show_rebook')).toHaveLength(0);
    await enableRebook();
    const on = await appt(await contact(), PAST);
    await markNoShow(on);
    await plan(on, 'appointment.updated');
    await plan(on, 'appointment.updated');
    expect((await rows(on)).filter((x) => x.kind === 'no_show_rebook')).toHaveLength(1);
  });
  it('SPEC-2-06-A3 undoing the no-show before the delay sends nothing', async () => {
    reset();
    await enableRebook();
    const id = await appt(await contact(), PAST);
    await markNoShow(id);
    await plan(id, 'appointment.updated');
    await updateAppointment(sys, id, { status: 'scheduled' }, { db: appDb, now: NOW });
    await plan(id, 'appointment.updated');
    await processDueReminders(IDS.tenantA, new Date(NOW.getTime() + 2 * 3600_000), deps());
    expect((await rows(id)).find((x) => x.kind === 'no_show_rebook')).toMatchObject({
      status: 'cancelled'
    });
    expect(sms.sent).toHaveLength(0);
  });
  it('SPEC-2-06-A5/A7 the rebook text goes through the gate with a rebook link that prefills only that contact', async () => {
    reset();
    await enableRebook();
    const cid = await contact();
    const id = await appt(cid, PAST);
    await markNoShow(id);
    await plan(id, 'appointment.updated');
    const due = new Date(NOW.getTime() + 61 * 60_000);
    await processDueReminders(IDS.tenantA, due, deps());
    const body = sms.sent.map((s) => s.body).find((b) => b.includes('/b/'))!;
    expect(body).toMatch(/missed you/);
    const token = body.match(/\/b\/([A-Za-z0-9_-]+)/)![1];
    const view = await getLinkView(token, { db: appDb, now: NOW });
    expect(view).toMatchObject({ purpose: 'rebook' });
    expect(view!.prefill!.firstName).toMatch(/^Lead/);
    const [l] =
      await tdb.admin`select expires_at, created_at from booking_links where appointment_id = ${id}`;
    expect(Math.round((new Date(l.expires_at).getTime() - due.getTime()) / 86_400_000)).toBe(14);
  });
  it('SPEC-2-06-A5 a rebook text without consent is not sent by SMS', async () => {
    reset();
    await enableRebook();
    const id = await appt(await contact(false), PAST);
    await markNoShow(id);
    await plan(id, 'appointment.updated');
    await processDueReminders(IDS.tenantA, new Date(NOW.getTime() + 61 * 60_000), deps());
    expect(sms.sent).toHaveLength(0);
  });
  it('SPEC-4-S1-02 catalog (T4-A2): marking a no-show emits appointment.no_show once, cancelling emits appointment.cancelled', async () => {
    const id = await appt(await contact(), PAST);
    const jobs = (name: string) =>
      tdb.admin`select data from pgboss.job where name = 'event.dispatch' and data->>'name' = ${name} and data->'payload'->>'appointmentId' = ${id}`;
    await markNoShow(id);
    // Saving the same status again changes nothing for n8n.
    await updateAppointment(sys, id, { status: 'no_show' }, { db: appDb, now: NOW });
    const noShow = await jobs('appointment.no_show');
    expect(noShow).toHaveLength(1);
    expect(Object.keys(noShow[0]!.data.payload).sort()).toEqual([
      'appointmentId',
      'resourceId',
      'serviceId',
      'source'
    ]);
    expect(await jobs('appointment.updated')).toHaveLength(2);
    await updateAppointment(sys, id, { status: 'cancelled' }, { db: appDb, now: NOW });
    expect(await jobs('appointment.cancelled')).toHaveLength(1);
    expect(await jobs('appointment.no_show')).toHaveLength(1);
  });
  it('SPEC-2-06-A6 auto-close marks completed only, never no_show', async () => {
    await tdb.admin`insert into booking_followup_settings (tenant_id, auto_close_enabled, auto_close_grace_minutes)
      values (${IDS.tenantA}, true, 30) on conflict (tenant_id) do update set auto_close_enabled = true, auto_close_grace_minutes = 30`;
    const id = await appt(await contact(), PAST);
    const closed = await autoCloseAppointments(IDS.tenantA, NOW, appDb);
    expect(closed).toBeGreaterThan(0);
    const ev =
      await tdb.admin`select 1 from pgboss.job where name = 'event.dispatch' and data->>'name' = 'appointment.updated' and data->'payload'->>'appointmentId' = ${id} and data->'payload'->>'status' = 'completed'`;
    expect(ev.length).toBe(1);
    expect((await tdb.admin`select status from appointments where id = ${id}`)[0].status).toBe(
      'completed'
    );
    expect(
      (
        await tdb.admin`select count(*)::int n from appointments where status = 'no_show' and id = ${id}`
      )[0].n
    ).toBe(0);
  });
});
