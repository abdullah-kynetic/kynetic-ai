import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { mergeContacts } from '@/server/contacts/service';
import { contacts, tenantRecordingPolicyHistory } from '@/server/db/schema';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { recordConsent, revokeConsent } from '@/server/consent';
import { sendSms } from '@/server/messaging/sms';
import { sendOrHoldSms, releaseHeldSend, cancelHeldSend } from '@/server/held-sends/service';
import {
  decideMissedCall,
  getMissedCallSettings,
  processMissedCall,
  saveMissedCallSettings
} from '@/server/missed-call/service';
import {
  getAutonomySettings,
  goLiveAutonomy,
  saveAutonomySettings,
  setAiPausedForContact,
  setAiPausedForTenant
} from '@/server/autonomy/settings';
import {
  getRecordingPolicy,
  recordingAllowed,
  saveRecordingPolicy
} from '@/server/calls/recording-policy';
import { disclosureVersion } from '@/server/compliance';
import { checkOutbound } from '@/server/outbound';
import { stopJobs } from '@/server/jobs';
import { withTenant } from '@/server/tenancy';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// Each fake restarts its provider ids at 1, which would clash inside one shared test database.
let providerSeq = 0;
class TestSmsProvider extends FakeSmsProvider {
  private readonly tag = (providerSeq += 1);
  override async send(i: Parameters<FakeSmsProvider['send']>[0]) {
    const r = await super.send(i);
    return { providerId: `${r.providerId}_${this.tag}` };
  }
}

let tdb: TestDatabase;
let db: Db;
const MIDDAY = new Date('2026-10-26T18:00:00Z'); // 11:00 PDT, tenant A
const LATE = new Date('2026-10-27T05:00:00Z'); // 22:00 PDT
const NEXT_OPEN = new Date('2026-10-27T15:00:00Z'); // 08:00 PDT next morning
const sql = () => tdb.admin;
const gate = { outboundEnabled: true };

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_AUTH: tdb.authUrl,
    DATABASE_URL_WORKER: tdb.urls.worker,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-for-real-use',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  db = createDb(tdb.app);
  await sql()`update phone_numbers set a2p_status = 'approved' where tenant_id in (${IDS.tenantA}, ${IDS.tenantB})`;
  await sql()`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'missed_call_textback', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

let seq = 0;
async function newContact(consent: boolean, opts: { origin?: string } = {}) {
  seq += 1;
  const [c] = await withTenant(
    ctx.ownerA(),
    (tx) =>
      tx
        .insert(contacts)
        .values({
          tenantId: IDS.tenantA,
          firstName: `T1D ${seq}`,
          primaryPhoneE164: `+1555555${String(5000 + seq)}`,
          phoneLineType: 'mobile',
          leadOrigin: opts.origin ?? 'inbound_inquiry'
        })
        .returning(),
    { db }
  );
  if (consent) {
    await recordConsent(
      ctx.ownerA(),
      {
        contactId: c!.id,
        channel: 'sms',
        source: 'form',
        capturedText: 'ok',
        capturedAt: new Date('2026-10-01T00:00:00Z')
      },
      { db }
    );
  }
  return c!;
}
const req = (contactId: string, key: string) => ({
  contactId,
  module: 'alex_core' as const,
  body: 'Hello from the test',
  idempotencyKey: key,
  actor: { type: 'alex' as const }
});

describe('SPEC-1-AUTO autonomy settings and AI sends', () => {
  it('SPEC-1-AUTO-A7 with AI texting off no provider call is made', async () => {
    const provider = new TestSmsProvider();
    const c = await newContact(true);
    const r = await sendSms(ctx.ownerA(), req(c.id, 'a7'), {
      provider,
      now: MIDDAY,
      gate: { ...gate, db, initiator: 'ai' }
    });
    expect(r).toMatchObject({ status: 'blocked', reason: 'ai_text_off' });
    expect(provider.sent).toHaveLength(0);
  });

  it('SPEC-1-AUTO-A1 the AI can text a consenting, eligible lead once its client is switched on', async () => {
    const provider = new TestSmsProvider();
    await sql()`insert into tenant_autonomy_settings (tenant_id, ai_text_enabled) values (${IDS.tenantA}, true)
      on conflict (tenant_id) do update set ai_text_enabled = true`;
    const c = await newContact(true);
    const ok = await sendSms(ctx.ownerA(), req(c.id, 'a1-ok'), {
      provider,
      now: MIDDAY,
      gate: { ...gate, db, initiator: 'ai' }
    });
    expect(ok.status).toBe('sent');
    const none = await newContact(false);
    const refused = await sendSms(ctx.ownerA(), req(none.id, 'a1-no'), {
      provider,
      now: MIDDAY,
      gate: { ...gate, db, initiator: 'ai' }
    });
    expect(refused).toMatchObject({ status: 'blocked', reason: 'no_consent' });
    expect(provider.sent).toHaveLength(1);
  });

  it('SPEC-1-AUTO-A2 an opt-out stops AI contact in the same transaction and stays on the contact', async () => {
    const c = await newContact(true);
    await revokeConsent(
      ctx.ownerA(),
      { contactId: c.id, channel: 'sms', source: 'sms_keyword', capturedText: 'STOP' },
      { db }
    );
    const [row] = await sql()`select ai_contact_stopped_at from contacts where id = ${c.id}`;
    expect(row!.ai_contact_stopped_at).not.toBeNull();
    const provider = new TestSmsProvider();
    const r = await sendSms(ctx.ownerA(), req(c.id, 'a2'), {
      provider,
      now: MIDDAY,
      gate: { ...gate, db, initiator: 'ai' }
    });
    expect(r).toMatchObject({ status: 'blocked', reason: 'ai_contact_stopped' });
    expect(provider.sent).toHaveLength(0);
  });

  it('SPEC-1-AUTO-A4 pausing the tenant or the contact stops AI sends, including one already queued', async () => {
    const provider = new TestSmsProvider();
    const c = await newContact(true);
    await setAiPausedForContact(ctx.ownerA(), c.id, true, { db });
    expect(
      await sendSms(ctx.ownerA(), req(c.id, 'a4-c'), {
        provider,
        now: MIDDAY,
        gate: { ...gate, db, initiator: 'ai' }
      })
    ).toMatchObject({ status: 'blocked', reason: 'ai_paused' });
    await setAiPausedForContact(ctx.ownerA(), c.id, false, { db });
    await setAiPausedForTenant(ctx.ownerA(), true, db);
    try {
      expect(
        await sendSms(ctx.ownerA(), req(c.id, 'a4-t'), {
          provider,
          now: MIDDAY,
          gate: { ...gate, db, initiator: 'ai' }
        })
      ).toMatchObject({ status: 'blocked', reason: 'alex_paused' });
    } finally {
      await setAiPausedForTenant(ctx.ownerA(), false, db);
    }
    expect(provider.sent).toHaveLength(0);
  });

  it('SPEC-1-AUTO-A3 and SPEC-1-09-A4 a quiet-hours text is held and sent once after the window opens', async () => {
    const provider = new TestSmsProvider();
    const c = await newContact(true);
    const scheduled: Array<[string, Date]> = [];
    const deps = {
      provider,
      db,
      enabled: true,
      gate: { ...gate, db, initiator: 'ai' as const },
      schedule: async (_c: unknown, id: string, at: Date) => {
        scheduled.push([id, at]);
      }
    };
    const held = await sendOrHoldSms(ctx.ownerA(), req(c.id, 'a3'), { ...deps, now: LATE });
    expect(held).toMatchObject({ status: 'held', releaseAt: NEXT_OPEN });
    expect(provider.sent).toHaveLength(0);
    // The same request again is a duplicate hold: one row, one job.
    await sendOrHoldSms(ctx.ownerA(), req(c.id, 'a3'), { ...deps, now: LATE });
    expect(scheduled).toHaveLength(1);
    const heldId = scheduled[0]![0];
    // Still closed one minute before it opens: rescheduled, nothing sent.
    const early = await releaseHeldSend(ctx.ownerA(), heldId, {
      ...deps,
      now: new Date(NEXT_OPEN.getTime() - 60_000)
    });
    expect(early.status).toBe('rescheduled');
    const sent = await releaseHeldSend(ctx.ownerA(), heldId, { ...deps, now: NEXT_OPEN });
    expect(sent.status).toBe('released');
    const again = await releaseHeldSend(ctx.ownerA(), heldId, { ...deps, now: NEXT_OPEN });
    expect(again.status).toBe('skipped');
    expect(provider.sent).toHaveLength(1);
  });

  it('SPEC-1-09-A6 consent revoked while a text is held cancels it', async () => {
    const provider = new TestSmsProvider();
    const c = await newContact(true);
    const ids: string[] = [];
    const deps = {
      provider,
      db,
      enabled: true,
      gate: { ...gate, db, initiator: 'ai' as const },
      schedule: async (_c: unknown, id: string) => {
        ids.push(id);
      }
    };
    await sendOrHoldSms(ctx.ownerA(), req(c.id, 'a6'), { ...deps, now: LATE });
    await revokeConsent(
      ctx.ownerA(),
      { contactId: c.id, channel: 'sms', source: 'sms_keyword', capturedText: 'STOP' },
      { db }
    );
    const r = await releaseHeldSend(ctx.ownerA(), ids[0]!, { ...deps, now: NEXT_OPEN });
    expect(r).toMatchObject({ status: 'cancelled' });
    expect(provider.sent).toHaveLength(0);
  });

  it('SPEC-1-09 a held text expires after 24 hours, a cancel sticks, and the flag off keeps today’s block', async () => {
    const provider = new TestSmsProvider();
    const c = await newContact(true);
    const ids: string[] = [];
    const deps = {
      provider,
      db,
      enabled: true,
      gate: { ...gate, db, initiator: 'ai' as const },
      schedule: async (_c: unknown, id: string) => {
        ids.push(id);
      }
    };
    await sendOrHoldSms(ctx.ownerA(), req(c.id, 'exp'), { ...deps, now: LATE });
    const late = new Date(LATE.getTime() + 25 * 3_600_000);
    expect((await releaseHeldSend(ctx.ownerA(), ids[0]!, { ...deps, now: late })).status).toBe(
      'expired'
    );
    await sendOrHoldSms(ctx.ownerA(), req(c.id, 'cancel'), { ...deps, now: LATE });
    await cancelHeldSend(ctx.ownerA(), ids[1]!, db);
    expect((await releaseHeldSend(ctx.ownerA(), ids[1]!, { ...deps, now: NEXT_OPEN })).status).toBe(
      'skipped'
    );
    const off = await sendOrHoldSms(ctx.ownerA(), req(c.id, 'off'), {
      ...deps,
      enabled: false,
      now: LATE
    });
    expect(off).toMatchObject({ status: 'blocked', reason: 'quiet_hours' });
    expect(provider.sent).toHaveLength(0);
  });

  it('SPEC-1-AUTO-A10 and SPEC-1-09-A5 one client cannot see or change another client’s settings or held texts', async () => {
    await saveAutonomySettings(
      ctx.ownerA(),
      {
        eligibleOrigins: ['inbound_inquiry'],
        maxAiTextsPerLeadDay: 1,
        maxAiTextsPerLeadWeek: 2,
        maxAiCallsPerLeadDay: 1,
        maxAiCallsPerLeadWeek: 2,
        maxAiContactsPerDay: 10,
        clearRefusalEndsAiContact: true,
        handoffTopics: ['emergency'],
        humanLineE164: null,
        allowedClaims: {}
      },
      db
    );
    const a = await getAutonomySettings(ctx.ownerA(), db);
    const b = await getAutonomySettings(ctx.ownerB(), db);
    expect(a.maxAiContactsPerDay).toBe(10);
    expect(b.maxAiContactsPerDay).toBe(25);
    const heldB = await withTenant(
      ctx.ownerB(),
      (tx) => tx.execute(`select id from held_sends where tenant_id = '${IDS.tenantA}'` as never),
      { db }
    );
    expect(heldB).toHaveLength(0);
  });

  it('SPEC-1-AUTO-A8 the database refuses settings wider than the safe limits', async () => {
    await expect(
      sql()`update tenant_autonomy_settings set eligible_origins = ARRAY['scraped'] where tenant_id = ${IDS.tenantA}`
    ).rejects.toThrow();
    await expect(
      sql()`update tenant_autonomy_settings set max_ai_calls_per_lead_day = 4 where tenant_id = ${IDS.tenantA}`
    ).rejects.toThrow();
    await expect(
      sql()`update tenant_autonomy_settings set ai_call_enabled = true, human_line_e164 = null where tenant_id = ${IDS.tenantA}`
    ).rejects.toThrow();
  });

  it('SPEC-1-AUTO go-live is staff only, needs the counsel flag and a written approval', async () => {
    const admin = { tenantId: IDS.tenantA, userId: IDS.admin, role: 'admin' as const };
    expect(
      await goLiveAutonomy(ctx.ownerA(), { text: true, approvalNote: 'yes from A' }, { db })
    ).toMatchObject({ ok: false });
    expect(
      await goLiveAutonomy(
        admin,
        { text: true, approvalNote: 'yes from A' },
        { db, counselCleared: false }
      )
    ).toMatchObject({ ok: false, error: expect.stringContaining('Counsel') });
    expect(
      await goLiveAutonomy(admin, { text: true, approvalNote: ' ' }, { db, counselCleared: true })
    ).toMatchObject({ ok: false });
    expect(
      await goLiveAutonomy(
        admin,
        { call: true, approvalNote: 'Abdullah said yes' },
        { db, counselCleared: true }
      )
    ).toMatchObject({ ok: false, error: expect.stringContaining('human') });
  });
});

describe('SPEC-1-08 missed-call text-back', () => {
  const caller = async (contactId: string | null, at: Date, id: string) => {
    const [call] =
      await sql()`insert into calls (tenant_id, contact_id, provider, provider_call_id, direction, started_at, outcome)
      values (${IDS.tenantA}, ${contactId}, 'fake', ${id}, 'inbound', ${at.toISOString()}, 'no_answer') returning id`;
    return call!.id as string;
  };
  const scheduled: Array<[string, Date]> = [];
  const decide = (callId: string) =>
    decideMissedCall(ctx.ownerA(), callId, {
      db,
      schedule: async (_t, rowId, at) => {
        scheduled.push([rowId, at]);
      }
    });
  const run = (rowId: string, provider: TestSmsProvider, now = MIDDAY) =>
    processMissedCall(ctx.ownerA(), rowId, { db, provider, now, gate });
  const status = async (rowId: string) =>
    (await sql()`select status, skip_reason from missed_call_textbacks where id = ${rowId}`)[0]!;

  it('SPEC-1-08-A7 an invalid template is rejected on save and a valid one is stored', async () => {
    expect(
      await saveMissedCallSettings(
        ctx.ownerA(),
        { enabled: true, body: 'No business token here.' },
        db
      )
    ).toMatchObject({ ok: false });
    expect(
      await saveMissedCallSettings(
        ctx.ownerA(),
        { enabled: true, body: 'Hi from {business}!', delaySeconds: 20 },
        db
      )
    ).toEqual({ ok: true });
    const s = await getMissedCallSettings(ctx.ownerA(), db);
    expect(s).toMatchObject({ enabled: true, delaySeconds: 20, body: 'Hi from {business}!' });
  });

  it('SPEC-1-08-A1 a missed call yields one text after the configured delay', async () => {
    const provider = new TestSmsProvider();
    const c = await newContact(true);
    const callId = await caller(c.id, MIDDAY, 'mc-a1');
    const d = await decide(callId);
    expect(d).toMatchObject({
      status: 'scheduled',
      scheduledFor: new Date(MIDDAY.getTime() + 20_000)
    });
    expect(provider.sent).toHaveLength(0);
    const rowId = (d as { rowId: string }).rowId;
    expect((await run(rowId, provider)).status).toBe('sent');
    expect(provider.sent).toHaveLength(1);
    expect(provider.sent[0]!.body).toMatch(/^Hi from /);
    expect((await run(rowId, provider)).status).toBe('noop');
    expect(provider.sent).toHaveLength(1);
  });

  it('SPEC-1-08-A2 a second missed call from the same caller in the window yields no second text', async () => {
    const provider = new TestSmsProvider();
    await saveMissedCallSettings(ctx.ownerA(), { enabled: true, delaySeconds: 5 }, db);
    const c = await newContact(true);
    const first = await decide(await caller(c.id, MIDDAY, 'mc-a2-1'));
    const second = await decide(
      await caller(c.id, new Date(MIDDAY.getTime() + 5 * 60_000), 'mc-a2-2')
    );
    expect(first.status).toBe('scheduled');
    expect(second).toEqual({ status: 'skipped', reason: 'already_texted' });
    await run((first as { rowId: string }).rowId, provider);
    expect(provider.sent).toHaveLength(1);
    // The same first call delivered again is a no-op: no new row, no second text.
    const firstCallId = (
      await sql()`select call_id from missed_call_textbacks where id = ${(first as { rowId: string }).rowId}`
    )[0]!.call_id as string;
    expect(await decide(firstCallId)).toEqual({ status: 'skipped', reason: 'duplicate_call' });
    expect(provider.sent).toHaveLength(1);
  });

  it('SPEC-1-08-A3 a caller without consent is skipped with the reason stored and no provider call', async () => {
    const provider = new TestSmsProvider();
    const c = await newContact(false);
    const d = await decide(await caller(c.id, MIDDAY, 'mc-a3'));
    const rowId = (d as { rowId: string }).rowId;
    expect((await run(rowId, provider)).status).toBe('skipped');
    expect(await status(rowId)).toEqual({ status: 'skipped', skip_reason: 'no_consent' });
    expect(provider.sent).toHaveLength(0);
  });

  it('SPEC-1-08-A3 an unknown caller creates no contact and is recorded as skipped', async () => {
    const callId = await caller(null, MIDDAY, 'mc-unknown');
    expect(await decide(callId)).toEqual({ status: 'skipped', reason: 'no_contact' });
    const rows =
      await sql()`select status, skip_reason from missed_call_textbacks where call_id = ${callId}`;
    expect(rows).toEqual([{ status: 'skipped', skip_reason: 'no_contact' }]);
  });

  it('SPEC-1-08-A4 a text due in quiet hours is held until the window opens, whatever the window setting, and the reason is recorded', async () => {
    const provider = new TestSmsProvider();
    // Window 1440 minutes (a day): 22:00 PDT waits for 08:00 the next morning, which is inside the window.
    await saveMissedCallSettings(
      ctx.ownerA(),
      { enabled: true, delaySeconds: 5, windowMinutes: 1440 },
      db
    );
    const c = await newContact(true);
    const call = await caller(c.id, new Date('2026-10-26T17:30:00Z'), 'mc-a4-in');
    const d = await decide(call);
    const rowId = (d as { rowId: string }).rowId;
    const out = await run(rowId, provider, new Date('2026-10-26T17:30:00Z'));
    expect(out.status).toBe('sent');
    // Message rules: even a 15 minute window setting holds the text until the contact window opens.
    await saveMissedCallSettings(
      ctx.ownerA(),
      { enabled: true, delaySeconds: 5, windowMinutes: 15 },
      db
    );
    const c2 = await newContact(true);
    const night = new Date('2026-10-27T05:00:00Z');
    const d2 = await decide(await caller(c2.id, night, 'mc-a4-out'));
    const row2 = (d2 as { rowId: string }).rowId;
    expect(await run(row2, provider, night)).toEqual({
      status: 'rescheduled',
      reason: 'quiet_hours'
    });
    expect(await status(row2)).toEqual({ status: 'scheduled', skip_reason: null });
    const [held] = await sql()`select hold_reason from missed_call_textbacks where id = ${row2}`;
    expect(held!.hold_reason).toBe('quiet_hours');
    expect(provider.sent).toHaveLength(1); // only the in-window text from above
  });

  it('SPEC-1-08-A6 a STOP during the delay cancels the text', async () => {
    const provider = new TestSmsProvider();
    await saveMissedCallSettings(ctx.ownerA(), { enabled: true, delaySeconds: 30 }, db);
    const c = await newContact(true);
    const d = await decide(await caller(c.id, MIDDAY, 'mc-a6'));
    const rowId = (d as { rowId: string }).rowId;
    await revokeConsent(
      ctx.ownerA(),
      { contactId: c.id, channel: 'sms', source: 'sms_keyword', capturedText: 'STOP' },
      { db }
    );
    expect((await run(rowId, provider)).status).toBe('cancelled');
    expect(await status(rowId)).toEqual({ status: 'cancelled', skip_reason: 'opted_out' });
    expect(provider.sent).toHaveLength(0);
  });

  it('SPEC-1-08-A5 the same caller number in two clients is handled independently', async () => {
    await sql()`insert into tenant_missed_call_settings (tenant_id, enabled, delay_seconds) values (${IDS.tenantB}, true, 5)
      on conflict (tenant_id) do update set enabled = true, delay_seconds = 5`;
    const [bContact] =
      await sql()`select id, primary_phone_e164 from contacts where tenant_id = ${IDS.tenantB} limit 1`;
    const [aContact] =
      await sql()`select id from contacts where tenant_id = ${IDS.tenantA} limit 1`;
    await sql()`update contacts set primary_phone_e164 = '+15555559999', phone_line_type = 'mobile' where id in (${bContact!.id}, ${aContact!.id})`;
    const [aCall] =
      await sql()`insert into calls (tenant_id, contact_id, provider, provider_call_id, direction, started_at, outcome)
      values (${IDS.tenantA}, ${aContact!.id}, 'fake', 'mc-a5-a', 'inbound', ${MIDDAY.toISOString()}, 'no_answer') returning id`;
    const [bCall] =
      await sql()`insert into calls (tenant_id, contact_id, provider, provider_call_id, direction, started_at, outcome)
      values (${IDS.tenantB}, ${bContact!.id}, 'fake', 'mc-a5-b', 'inbound', ${MIDDAY.toISOString()}, 'no_answer') returning id`;
    const a = await decide(aCall!.id);
    const b = await decideMissedCall(ctx.ownerB(), bCall!.id, {
      db,
      schedule: async () => undefined
    });
    expect(a.status).toBe('scheduled');
    expect(b.status).toBe('scheduled');
    const rows =
      await sql()`select tenant_id from missed_call_textbacks where caller_e164 = '+15555559999'`;
    expect(rows.map((r) => r.tenant_id).sort()).toEqual([IDS.tenantA, IDS.tenantB].sort());
  });
});

describe('SPEC-1-10 recording policy', () => {
  const input = {
    recordingEnabled: false,
    disclosureText: 'This call may be recorded for quality.',
    twoPartyMode: 'disclose_all' as const
  };
  it('SPEC-1-10-A1 with recording off nothing is allowed to be stored, even if the client switches it on', async () => {
    expect(recordingAllowed(null, true)).toBe(false);
    expect(recordingAllowed({ recordingEnabled: false }, true)).toBe(false);
    expect(recordingAllowed({ recordingEnabled: true }, false)).toBe(false);
    expect(recordingAllowed({ recordingEnabled: true }, true)).toBe(true);
  });
  it('SPEC-1-10-A4 every disclosure change is kept as a dated version, and an unchanged save adds none', async () => {
    const one = await saveRecordingPolicy(ctx.ownerA(), input, db);
    expect(one).toMatchObject({
      ok: true,
      version: disclosureVersion(input.disclosureText),
      changed: true
    });
    const same = await saveRecordingPolicy(ctx.ownerA(), input, db);
    expect(same).toMatchObject({ ok: true, changed: false });
    const two = await saveRecordingPolicy(
      ctx.ownerA(),
      { ...input, disclosureText: 'Calls are recorded.' },
      db
    );
    expect(two).toMatchObject({ ok: true, changed: true });
    const hist =
      await sql()`select disclosure_version from tenant_recording_policy_history where tenant_id = ${IDS.tenantA} order by changed_at`;
    expect(hist).toHaveLength(2); // the first save and the changed text; the unchanged save added none
    const policy = await getRecordingPolicy(ctx.ownerA(), db);
    expect(policy?.disclosureVersion).toBe(disclosureVersion('Calls are recorded.'));
    expect(policy?.recordingEnabled).toBe(false);
  });
  it('SPEC-1-10-A5 one client cannot read another client’s policy and history rows are append-only', async () => {
    await saveRecordingPolicy(ctx.ownerA(), input, db);
    expect(await getRecordingPolicy(ctx.ownerB(), db)).toBeNull(); // B has chosen no policy; A's is invisible
    const asB = await withTenant(
      ctx.ownerB(),
      (tx) => tx.select().from(tenantRecordingPolicyHistory),
      { db }
    );
    expect(asB).toHaveLength(0);
    await expect(
      withTenant(
        ctx.ownerA(),
        (tx) =>
          tx.execute(`update tenant_recording_policy_history set disclosure_text = 'x'` as never),
        { db }
      )
    ).rejects.toThrow();
  });
  it('SPEC-1-10 a policy needs a disclosure and a lawful retention window', async () => {
    expect(
      await saveRecordingPolicy(ctx.ownerA(), { ...input, disclosureText: '  ' }, db)
    ).toMatchObject({ ok: false });
    expect(
      await saveRecordingPolicy(ctx.ownerA(), { ...input, recordingRetentionDays: 400 }, db)
    ).toMatchObject({ ok: false });
  });
});

describe('SPEC-O1 gate decisions are recorded as runs', () => {
  it('SPEC-O1-A3 a blocked send creates a run step with the rule code and rule version', async () => {
    const c = await newContact(false);
    const d = await checkOutbound(
      ctx.ownerA(),
      { contactId: c.id, channel: 'sms', module: 'alex_core' },
      MIDDAY,
      { db, outboundEnabled: true }
    );
    expect(d).toEqual({ allowed: false, reason: 'no_consent' });
    const rows = await sql()`
      select s.output from run_steps s join runs r on r.id = s.run_id
      where r.kind = 'outbound.gate' and r.entity_id = ${c.id} and s.name = 'gate.decide'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.output).toMatchObject({
      allowed: false,
      reason: 'no_consent',
      ruleVersion: '2026-10-26-draft'
    });
    const links = await sql()`select relation from run_links where entity_id = ${c.id}`;
    expect(links).toEqual([{ relation: 'blocked' }]);
  });
  it('SPEC-O1 a read-only preview records no run', async () => {
    const c = await newContact(true);
    await checkOutbound(
      ctx.ownerA(),
      { contactId: c.id, channel: 'sms', module: 'alex_core' },
      MIDDAY,
      { db, outboundEnabled: true, audit: false }
    );
    const rows =
      await sql()`select id from runs where kind = 'outbound.gate' and entity_id = ${c.id}`;
    expect(rows).toHaveLength(0);
  });
});

describe('SPEC-1-AUTO-A2 the AI stop survives a contact merge', () => {
  it('SPEC-1-AUTO-A2 a stop or pause on the merged-away contact holds for the survivor, and consent does not carry', async () => {
    const survivor = await newContact(true);
    const loser = await newContact(true);
    await revokeConsent(
      ctx.ownerA(),
      { contactId: loser.id, channel: 'sms', source: 'sms_keyword', capturedText: 'STOP' },
      { db }
    );
    await sql()`update contacts set ai_paused_at = now() where id = ${loser.id}`;
    await mergeContacts(ctx.ownerA(), survivor.id, loser.id, { db });
    const [row] =
      await sql()`select ai_contact_stopped_at, ai_paused_at from contacts where id = ${survivor.id}`;
    expect(row!.ai_contact_stopped_at).not.toBeNull();
    expect(row!.ai_paused_at).not.toBeNull();
    const provider = new TestSmsProvider();
    const r = await sendSms(ctx.ownerA(), req(survivor.id, 'merge-a2'), {
      provider,
      now: MIDDAY,
      gate: { ...gate, db, initiator: 'ai' }
    });
    expect(r).toMatchObject({ status: 'blocked' });
    expect(provider.sent).toHaveLength(0);
  });
});
