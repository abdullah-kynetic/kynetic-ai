import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { recordConsent } from '@/server/consent';
import { createDb, type Db } from '@/server/db/client';
import { deliverAutomationStep, registerAutomationSubscribers } from '@/server/automations/worker';
import { setAiPausedForContact } from '@/server/autonomy/settings';
import { clearSubscribers, deliver, type EventEnvelope } from '@/server/events';
import { stopJobs } from '@/server/jobs';
import {
  decideMissedCall,
  prepareOwnerSummary,
  processMissedCall,
  recordCallerChoice,
  saveMissedCallSettings
} from '@/server/missed-call/service';
import { recordCallerChoiceFromReply } from '@/server/missed-call/caller-choice';
import { withTenant } from '@/server/tenancy';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// Message rules (docs/message-rules/README.md) against a real database, synthetic seed data only.
// Nothing is sent: the SMS provider is the in-memory fake and OUTBOUND_ENABLED stays false.

let providerSeq = 0;
class TestSms extends FakeSmsProvider {
  private readonly tag = (providerSeq += 1);
  override async send(i: Parameters<FakeSmsProvider['send']>[0]) {
    const r = await super.send(i);
    return { providerId: `${r.providerId}_${this.tag}` };
  }
}

let tdb: TestDatabase;
let db: Db;
let contactId: string;
let automationId: string;
const MIDDAY = new Date('2026-10-26T18:00:00Z'); // 11:00 PDT
const NIGHT = new Date('2026-10-27T05:00:00Z'); // 22:00 PDT
const sql = () => tdb.admin;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  const { a } = await seedTwoTenants(tdb.admin);
  contactId = a.contactId;
  automationId = a.automationId;
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_AUTH: tdb.authUrl,
    DATABASE_URL_WORKER: tdb.urls.worker,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-for-real-use',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  delete process.env.OUTBOUND_ENABLED;
  db = createDb(tdb.app);
  (
    globalThis as typeof globalThis & {
      __kyneticDb?: Db;
      __kyneticWorkerDb?: Db;
    }
  ).__kyneticDb = db;
  (
    globalThis as typeof globalThis & {
      __kyneticDb?: Db;
      __kyneticWorkerDb?: Db;
    }
  ).__kyneticWorkerDb = createDb(tdb.worker);
  await sql()`update phone_numbers set a2p_status = 'approved' where tenant_id = ${IDS.tenantA}`;
  await sql()`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'missed_call_textback', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  await sql()`update automations set enabled = true where id = ${automationId}`;
  await recordConsent(
    ctx.ownerA(),
    {
      contactId,
      channel: 'sms',
      source: 'form',
      capturedText: 'Synthetic test consent',
      capturedAt: new Date('2026-10-01T00:00:00Z')
    },
    { db }
  );
});
afterAll(async () => {
  clearSubscribers();
  await stopJobs();
  const g = globalThis as typeof globalThis & {
    __kyneticDb?: Db;
    __kyneticWorkerDb?: Db;
  };
  delete g.__kyneticDb;
  delete g.__kyneticWorkerDb;
  await tdb?.drop();
});

let seq = 0;
async function contact(lineType: string | null, opts: { tz?: string } = {}) {
  seq += 1;
  const [c] =
    await sql()`insert into contacts (tenant_id, first_name, phones, primary_phone_e164, phone_line_type, timezone)
    values (${IDS.tenantA}, ${`Rules ${seq}`}, ARRAY[${`+1555551${String(1000 + seq)}`}], ${`+1555551${String(1000 + seq)}`}, ${lineType}, ${opts.tz ?? 'America/Los_Angeles'})
    returning id`;
  await recordConsent(
    ctx.ownerA(),
    {
      contactId: c!.id,
      channel: 'sms',
      source: 'form',
      capturedText: 'Synthetic test consent',
      capturedAt: new Date('2026-10-01T00:00:00Z')
    },
    { db }
  );
  return c!.id as string;
}
const call = async (cId: string, at: Date, id: string) =>
  (
    await sql()`insert into calls (tenant_id, contact_id, provider, provider_call_id, direction, started_at, outcome)
      values (${IDS.tenantA}, ${cId}, 'fake', ${id}, 'inbound', ${at.toISOString()}, 'no_answer') returning id`
  )[0]!.id as string;
const decide = (callId: string) =>
  decideMissedCall(ctx.ownerA(), callId, {
    db,
    schedule: async () => undefined
  });
const row = async (callId: string) =>
  (await sql()`select * from missed_call_textbacks where call_id = ${callId}`)[0]!;

describe('Speed to Lead with Missed Call Text Back rules', () => {
  it('the saved delay must be 5 to 30 seconds and the default is 5', async () => {
    expect(
      await saveMissedCallSettings(ctx.ownerA(), { enabled: true, delaySeconds: 4 }, db)
    ).toMatchObject({ ok: false });
    expect(
      await saveMissedCallSettings(ctx.ownerA(), { enabled: true, delaySeconds: 31 }, db)
    ).toMatchObject({ ok: false });
    expect(await saveMissedCallSettings(ctx.ownerA(), { enabled: true }, db)).toEqual({ ok: true });
    const [s] =
      await sql()`select delay_seconds from tenant_missed_call_settings where tenant_id = ${IDS.tenantA}`;
    expect(s!.delay_seconds).toBe(5);
    const c = await contact('mobile');
    const d = await decide(await call(c, MIDDAY, 'mr-delay'));
    expect(d).toMatchObject({
      status: 'scheduled',
      scheduledFor: new Date(MIDDAY.getTime() + 5_000)
    });
  });

  it('a landline gets no text and is not flagged', async () => {
    const c = await contact('landline');
    const callId = await call(c, MIDDAY, 'mr-landline');
    expect(await decide(callId)).toEqual({
      status: 'skipped',
      reason: 'landline'
    });
    expect(await row(callId)).toMatchObject({
      status: 'skipped',
      skip_reason: 'landline',
      flagged_for_person: false
    });
  });

  it('an unknown or missing line type gets no text and is flagged for a person', async () => {
    for (const [type, id] of [
      ['unknown', 'mr-unknown'],
      [null, 'mr-null']
    ] as const) {
      const c = await contact(type);
      const callId = await call(c, MIDDAY, id);
      expect(await decide(callId)).toEqual({
        status: 'skipped',
        reason: 'line_type_unknown'
      });
      expect(await row(callId)).toMatchObject({
        skip_reason: 'line_type_unknown',
        flagged_for_person: true
      });
    }
  });

  it('a text due in quiet hours is planned for the next open time with the reason recorded', async () => {
    const c = await contact('mobile');
    const callId = await call(c, NIGHT, 'mr-quiet');
    const d = await decide(callId);
    expect(d).toMatchObject({
      status: 'scheduled',
      scheduledFor: new Date('2026-10-27T15:00:00Z')
    });
    expect(await row(callId)).toMatchObject({ hold_reason: 'quiet_hours' });
  });

  it('human takeover stops the missed-call text', async () => {
    const c = await contact('mobile');
    await setAiPausedForContact(ctx.ownerA(), c, true, { db });
    const callId = await call(c, MIDDAY, 'mr-takeover');
    expect(await decide(callId)).toEqual({
      status: 'skipped',
      reason: 'human_takeover'
    });
  });

  it('with OUTBOUND_ENABLED false no provider call is made', async () => {
    const provider = new TestSms();
    const c = await contact('mobile');
    const callId = await call(c, MIDDAY, 'mr-off');
    const d = (await decide(callId)) as { rowId: string };
    const out = await processMissedCall(ctx.ownerA(), d.rowId, {
      db,
      provider,
      now: MIDDAY,
      gate: { outboundEnabled: false }
    });
    expect(out.status).not.toBe('sent');
    expect(provider.sent).toHaveLength(0);
  });

  it('records the caller choice and prepares an in-app owner summary with no phone number', async () => {
    const c = await contact('mobile');
    const callId = await call(c, MIDDAY, 'mr-choice');
    await decide(callId);
    expect(await recordCallerChoice(ctx.ownerA(), callId, 'text', db)).toBe(true);
    const summary = await prepareOwnerSummary(ctx.ownerA(), callId, {
      callerReplied: true,
      db
    });
    expect(summary).toContain('keep going by text');
    expect(summary).not.toMatch(/\+?\d{7,}/);
    expect(await row(callId)).toMatchObject({ caller_choice: 'text' });
    const [r] =
      await sql()`select owner_summary, owner_summary_at from missed_call_textbacks where call_id = ${callId}`;
    expect(r!.owner_summary).toBe(summary);
    expect(r!.owner_summary_at).not.toBeNull();
  });
});

const newRun = async () =>
  (
    await sql()`insert into automation_runs (tenant_id, automation_id, contact_id, next_run_at)
      values (${IDS.tenantA}, ${automationId}, ${contactId}, now()) returning id`
  )[0]!.id as string;
const status = async (id: string) =>
  (await sql()`select status, stop_reason from automation_runs where id = ${id}`)[0]!;
const fire = async (name: string, sub: string) => {
  clearSubscribers();
  registerAutomationSubscribers();
  const event: EventEnvelope = {
    id: crypto.randomUUID(),
    name,
    version: 1,
    tenantId: IDS.tenantA,
    occurredAt: MIDDAY.toISOString(),
    actor: { type: 'system' },
    payload: { contactId }
  };
  await deliver(event, sub);
};

describe('caller choice from a reply', () => {
  it('records TEXT, MESSAGE or CALL once after a sent missed-call text, and ignores anything else', async () => {
    const c = await contact('mobile');
    const callId = await call(c, MIDDAY, 'mr-reply');
    await decide(callId);
    await sql()`update missed_call_textbacks set status = 'sent' where call_id = ${callId}`;
    const reply = (body: string) =>
      withTenant(ctx.ownerA(), (tx) => recordCallerChoiceFromReply(tx, c, body, MIDDAY), { db });
    expect(await reply('I need a new kitchen')).toBeNull();
    expect(await reply('call')).toBe('team');
    expect(await row(callId)).toMatchObject({ caller_choice: 'team', flagged_for_person: true });
    expect(await reply('text')).toBeNull(); // the first clear choice stands
  });
});

describe('stop rules for runs', () => {
  it.each([
    ['message.received', 'automation-stop-message.received', 'stopped_reply'],
    ['appointment.booked', 'automation-stop-appointment.booked', 'stopped_booked'],
    ['deal.won', 'automation-stop-deal.won', 'stopped_won_lost'],
    ['deal.lost', 'automation-stop-deal.lost', 'stopped_won_lost'],
    ['consent.revoked', 'automation-cancel-consent.revoked', 'cancelled']
  ])('%s ends the active run', async (name, sub, expected) => {
    const id = await newRun();
    await fire(name, sub);
    expect((await status(id)).status).toBe(expected);
  });

  it('turning human takeover on cancels active runs, and a paused contact is never texted', async () => {
    const id = await newRun();
    await setAiPausedForContact(ctx.ownerA(), contactId, true, { db });
    expect(await status(id)).toMatchObject({
      status: 'cancelled',
      stop_reason: 'human_takeover'
    });
    const provider = new TestSms();
    const id2 = await newRun();
    await deliverAutomationStep({ tenantId: IDS.tenantA, runId: id2 }, { provider, now: MIDDAY });
    expect(provider.sent).toHaveLength(0);
    await setAiPausedForContact(ctx.ownerA(), contactId, false, { db });
  });
});
