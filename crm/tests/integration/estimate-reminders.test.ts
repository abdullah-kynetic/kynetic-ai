import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { planForEvent } from '@/server/appointments';
import {
  planEstimateReminders,
  processDueEstimateReminders,
  renderEstimateTemplate,
  DEFAULT_ESTIMATE_TEMPLATE,
  saveEstimateSettings
} from '@/server/estimate-reminders';
import { recordConsent } from '@/server/consent';
import { createDb, type Db } from '@/server/db/client';
import { getEnv } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import { withTenant } from '@/server/tenancy';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-ER-01. Providers are fakes; nothing leaves the process.
const NOW = new Date('2026-10-26T19:00:00Z'); // 12:00 PDT
const START = new Date('2026-10-29T19:00:00Z');
const D1 = new Date('2026-10-28T19:05:00Z'); // just after the 24 h reminder is due
const sys = { tenantId: IDS.tenantA, role: 'system' as const };
const gate = { outboundEnabled: true };
let tdb: TestDatabase;
let appDb: Db;
let n = 0;
let estimateSvc: string;
let otherSvc: string;
const sms = new FakeSmsProvider();
const email = new FakeEmailProvider();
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
  [{ id: estimateSvc }] =
    await tdb.admin`insert into services (tenant_id, slug, name, duration_minutes) values (${IDS.tenantA}, 'er-estimate', 'Free estimate', 60) returning id`;
  [{ id: otherSvc }] =
    await tdb.admin`insert into services (tenant_id, slug, name, duration_minutes) values (${IDS.tenantA}, 'er-other', 'Consultation', 60) returning id`;
}, 120_000);
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});

async function setSettings(over: Record<string, unknown> = {}) {
  await tdb.admin`delete from estimate_reminder_settings where tenant_id = ${IDS.tenantA}`;
  await withTenant(sys, (tx) =>
    saveEstimateSettings(tx, {
      enabled: true,
      serviceIds: [estimateSvc],
      ...over
    })
  );
}
async function contact(smsConsent = true, emailConsent = true) {
  n += 1;
  const [c] =
    await tdb.admin`insert into contacts (tenant_id, first_name, primary_phone_e164, primary_email, timezone)
    values (${IDS.tenantA}, ${'Home' + n}, ${`+1555555${7100 + n}`}, ${`h${n}@example.test`}, 'America/Los_Angeles') returning id`;
  const channels = [
    ...(smsConsent ? ['sms' as const] : []),
    ...(emailConsent ? ['email' as const] : [])
  ];
  for (const channel of channels)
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
async function appt(contactId: string, serviceId = estimateSvc, startsAt = START) {
  const [r] =
    await tdb.admin`insert into resources (tenant_id, name) values (${IDS.tenantA}, ${'er-room-' + ++n}) returning id`;
  const [a] =
    await tdb.admin`insert into appointments (tenant_id, resource_id, contact_id, service_id, starts_at, ends_at, booked_by, created_at, updated_at)
    values (${IDS.tenantA}, ${r.id}, ${contactId}, ${serviceId}, ${startsAt}, ${new Date(startsAt.getTime() + 3600_000)}, 'alex', ${new Date(NOW.getTime() - 60_000)}, ${new Date(NOW.getTime() - 60_000)})
    returning id`;
  return a.id as string;
}
const plan = (id: string) =>
  withTenant(sys, (tx) => planEstimateReminders(tx, { appointmentId: id }, NOW));
const rows = (id: string) =>
  tdb.admin`select status, skip_reason, channel, due_at from estimate_reminders where appointment_id = ${id} order by due_at`;
const reset = () => {
  sms.sent.length = 0;
  email.sent.length = 0;
};
beforeEach(async () => {
  await tdb.admin`delete from estimate_reminders`;
  await tdb.admin`delete from appointment_reminders`;
  await setSettings();
});

describe('estimate reminders planning (SPEC-ER-01)', () => {
  it('SPEC-ER-01-A1 a booked estimate visit plans one pending row per offset', async () => {
    const id = await appt(await contact());
    await plan(id);
    const r = await rows(id);
    expect(r.map((x) => x.status)).toEqual(['pending', 'pending']);
    expect(r.map((x) => new Date(x.due_at).toISOString())).toEqual([
      '2026-10-28T19:00:00.000Z',
      '2026-10-29T17:00:00.000Z'
    ]);
  });

  it('SPEC-ER-01-A1 offsets already past are dropped', async () => {
    const id = await appt(await contact(), estimateSvc, new Date('2026-10-26T20:00:00Z'));
    await plan(id);
    expect(await rows(id)).toHaveLength(0); // 24 h and 2 h before 20:00Z are both before NOW
  });

  it('SPEC-ER-01-A2 a service that is not listed, or the setting off, plans nothing', async () => {
    const other = await appt(await contact(), otherSvc);
    await plan(other);
    expect(await rows(other)).toHaveLength(0);
    await setSettings({ enabled: false });
    const off = await appt(await contact());
    await plan(off);
    expect(await rows(off)).toHaveLength(0);
  });

  it('SPEC-ER-01-A3 a covered visit gets no generic reminder rows but keeps its confirmation', async () => {
    const id = await appt(await contact());
    await withTenant(sys, (tx) =>
      planForEvent(tx, { name: 'appointment.booked', appointmentId: id }, NOW)
    );
    const kinds = (
      await tdb.admin`select kind from appointment_reminders where appointment_id = ${id}`
    ).map((x) => x.kind);
    expect(kinds).toEqual(['confirmation']);
    // and a visit for another service still gets the generic reminders
    const other = await appt(await contact(), otherSvc);
    await withTenant(sys, (tx) =>
      planForEvent(tx, { name: 'appointment.booked', appointmentId: other }, NOW)
    );
    const otherKinds = (
      await tdb.admin`select kind from appointment_reminders where appointment_id = ${other}`
    ).map((x) => x.kind);
    expect(otherKinds.filter((k) => k === 'reminder')).toHaveLength(2);
  });

  it('SPEC-ER-01-A4 a duplicate event plans once', async () => {
    const id = await appt(await contact());
    await plan(id);
    await plan(id);
    expect(await rows(id)).toHaveLength(2);
  });

  it('SPEC-ER-01-A5 moving the visit replaces pending rows; cancel, no-show and completed cancel them', async () => {
    const id = await appt(await contact());
    await plan(id);
    const later = new Date(START.getTime() + 86_400_000);
    await tdb.admin`update appointments set starts_at = ${later}, ends_at = ${new Date(later.getTime() + 3600_000)} where id = ${id}`;
    await plan(id);
    let r = await rows(id);
    expect(r.filter((x) => x.status === 'pending')).toHaveLength(2);
    expect(r.filter((x) => x.status === 'cancelled')).toHaveLength(2);
    for (const status of ['cancelled', 'no_show', 'completed']) {
      await tdb.admin`update appointments set status = ${status} where id = ${id}`;
      await plan(id);
      r = await rows(id);
      expect(r.some((x) => x.status === 'pending')).toBe(false);
      await tdb.admin`update appointments set status = 'scheduled' where id = ${id}`;
      await plan(id);
    }
  });
});

describe('estimate reminders sending (SPEC-ER-01)', () => {
  it('SPEC-ER-01-A6 a due reminder sends one text with the prep note and is not sent twice', async () => {
    reset();
    await setSettings({
      prepNote: 'Please clear the area around the kitchen.'
    });
    const id = await appt(await contact());
    await plan(id);
    await processDueEstimateReminders(IDS.tenantA, D1, deps());
    await processDueEstimateReminders(IDS.tenantA, D1, deps());
    expect((await rows(id)).filter((x) => x.status === 'sent')).toHaveLength(1);
    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0]!.body).toContain('Please clear the area around the kitchen.');
    expect(sms.sent[0]!.body).toContain('/b/');
    expect(sms.sent[0]!.body).not.toMatch(/\{[a-z_]+\}/);
  });

  it('SPEC-ER-01-A7 no text consent falls back to email; no consent at all sends nothing', async () => {
    reset();
    const id = await appt(await contact(false, true));
    await plan(id);
    await processDueEstimateReminders(IDS.tenantA, D1, deps());
    expect(sms.sent).toHaveLength(0);
    expect(email.sent).toHaveLength(1);
    expect((await rows(id))[0]).toMatchObject({
      status: 'sent',
      channel: 'email'
    });

    reset();
    const none = await appt(await contact(false, false));
    await plan(none);
    await processDueEstimateReminders(IDS.tenantA, D1, deps());
    expect(sms.sent).toHaveLength(0);
    expect(email.sent).toHaveLength(0);
    const r = (await rows(none))[0]!;
    expect(r.status).toBe('skipped');
    expect(r.skip_reason).toMatch(/^blocked:/);
  });

  it('SPEC-ER-01-A8 quiet hours move the row to the window open; skipped if the visit starts first', async () => {
    reset();
    await setSettings({ channelPreference: 'sms_only' }); // email is not held by quiet hours
    // visit 06:00Z on the 29th: the 24 h reminder is due 06:00Z on the 28th, which is 23:00 PDT on the 27th
    const visit = new Date('2026-10-29T06:00:00Z');
    const id = await appt(await contact(), estimateSvc, visit);
    await plan(id);
    const due = new Date((await rows(id))[0]!.due_at);
    await processDueEstimateReminders(IDS.tenantA, new Date(due.getTime() + 5 * 60_000), deps());
    const moved = (await rows(id))[0]!;
    expect(sms.sent).toHaveLength(0);
    expect(moved.status).toBe('pending');
    expect(new Date(moved.due_at).getTime()).toBeGreaterThan(due.getTime());

    // a visit that starts inside the closed window: nothing to wait for
    reset();
    const early = new Date('2026-10-28T10:00:00Z'); // 03:00 PDT
    const id2 = await appt(await contact(), estimateSvc, early);
    await tdb.admin`insert into estimate_reminders (tenant_id, appointment_id, due_at) values (${IDS.tenantA}, ${id2}, ${new Date('2026-10-28T09:00:00Z')})`;
    await processDueEstimateReminders(IDS.tenantA, new Date('2026-10-28T09:05:00Z'), deps());
    expect((await rows(id2))[0]).toMatchObject({
      status: 'skipped',
      skip_reason: 'quiet_hours_missed'
    });
    expect(sms.sent).toHaveLength(0);
  });

  it('SPEC-ER-01-A9 stale and past-start rows are skipped', async () => {
    reset();
    const id = await appt(await contact());
    await plan(id);
    await processDueEstimateReminders(IDS.tenantA, new Date('2026-10-28T19:40:00Z'), deps());
    expect((await rows(id))[0]).toMatchObject({
      status: 'skipped',
      skip_reason: 'stale'
    });
    const id2 = await appt(await contact());
    await tdb.admin`insert into estimate_reminders (tenant_id, appointment_id, due_at) values (${IDS.tenantA}, ${id2}, ${new Date('2026-10-29T18:55:00Z')})`;
    await processDueEstimateReminders(IDS.tenantA, new Date('2026-10-29T19:10:00Z'), deps());
    expect((await rows(id2))[0]!.status).toBe('skipped');
    expect(sms.sent).toHaveLength(0);
  });

  it('SPEC-ER-01-A10 flag off or setting off sends nothing and calls no provider', async () => {
    reset();
    const id = await appt(await contact());
    await plan(id);
    await processDueEstimateReminders(IDS.tenantA, D1, deps({ enabled: false }));
    expect((await rows(id))[0]).toMatchObject({
      status: 'skipped',
      skip_reason: 'disabled'
    });
    expect(sms.sent).toHaveLength(0);
    expect(email.sent).toHaveLength(0);

    const id2 = await appt(await contact());
    await plan(id2);
    await setSettings({ enabled: false });
    await processDueEstimateReminders(IDS.tenantA, D1, deps());
    expect((await rows(id2))[0]).toMatchObject({
      status: 'skipped',
      skip_reason: 'disabled'
    });
    expect(sms.sent).toHaveLength(0);
  });

  it('SPEC-ER-01-A10 the kill switch stops a send even when everything else is on', async () => {
    reset();
    const id = await appt(await contact());
    await plan(id);
    await processDueEstimateReminders(IDS.tenantA, D1, deps({ gate: { outboundEnabled: false } }));
    expect(sms.sent).toHaveLength(0);
    expect(email.sent).toHaveLength(0);
    expect((await rows(id))[0]!.status).not.toBe('sent');
  });
});

describe('estimate reminders isolation, wording and flag (SPEC-ER-01)', () => {
  it('SPEC-ER-01-A12 tenant B cannot read tenant A settings or rows', async () => {
    const id = await appt(await contact());
    await plan(id);
    const asB = await withTenant({ tenantId: IDS.tenantB, role: 'system' }, async (tx) => ({
      s: await tx.execute(`select tenant_id from estimate_reminder_settings`),
      r: await tx.execute(`select tenant_id, appointment_id from estimate_reminders`)
    }));
    for (const rowset of [asB.s, asB.r] as unknown as {
      tenant_id: string;
      appointment_id?: string;
    }[][]) {
      expect(rowset.every((x) => x.tenant_id === IDS.tenantB)).toBe(true);
    }
    expect(
      (asB.r as unknown as { appointment_id: string }[]).some((x) => x.appointment_id === id)
    ).toBe(false);
  });

  it('SPEC-ER-01-A11 only whitelisted variables are filled', () => {
    const out = renderEstimateTemplate(DEFAULT_ESTIMATE_TEMPLATE + ' {secret} {tenant_id}', {
      first_name: 'Sam',
      business: 'Remodeler X',
      when: 'Thu, Oct 29, 12:00 PM',
      prep: ' Clear the area.',
      link: 'https://portal.example.test/b/abc'
    });
    expect(out).toContain('Sam');
    expect(out).toContain('Remodeler X');
    expect(out).toContain('Clear the area.');
    expect(out).not.toMatch(/\{|\}|secret|tenant_id/);
  });

  it('SPEC-ER-01-A13 the env flag defaults to off', () => {
    expect(getEnv().ESTIMATE_REMINDERS_ENABLED).toBe(false);
  });
});
