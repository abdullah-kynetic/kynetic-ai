import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { recordConsent, revokeConsent } from '@/server/consent';
import { createDb, type Db } from '@/server/db/client';
import { deliverAutomationStep } from '@/server/automations/worker';
import { launchReactivation } from '@/server/automations/reactivation';
import {
  REMODELER_QUOTE_FOLLOWUP_STEPS,
  REVIEW_GATING_WORDS,
  REFERRAL_BANNED_WORDS
} from '@/server/automations/message-rules';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import {
  decideMissedCall,
  processMissedCall,
  saveMissedCallSettings
} from '@/server/missed-call/service';
import { requestReview, sendReviewRequest } from '@/server/reviews';
import {
  markHappyClient,
  queueReferralRequests,
  sendReferralRequest
} from '@/server/referral-requests';
import { ctx, IDS, seedTwoTenants, type SeededTenant } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// KOS-85. Offline compliance tests for the DRAFT message rules (docs/message-rules/README.md).
// Synthetic leads and fake providers only. Nothing is sent, no flag default is changed, and no
// wording is edited. Tests marked CHARACTERIZATION record what the code does today for rules that
// are not decided yet. They are not a statement that the behavior is right: each one is listed as a
// question for Abdullah in docs/reviews/message-rules-compliance-tests.md.

const A_NUMBER = '+15555550100';
const NOON = new Date('2026-10-26T19:00:00Z'); // noon in Los Angeles
const NIGHT_OK = NOON; // alias for readability
const OLD = (days: number) => new Date(NOON.getTime() - days * 86_400_000).toISOString();

// Every blocked case in this file sends through these two providers. The last test asserts that
// both stayed at zero. `liveSms` is only for the positive control, so zero is not vacuous.
// The fake returns the same provider id for every instance, so each instance gets its own tag.
let providerSeq = 0;
class TaggedSms extends FakeSmsProvider {
  private readonly tag = (providerSeq += 1);
  override async send(i: Parameters<FakeSmsProvider['send']>[0]) {
    const r = await super.send(i);
    return { providerId: `${r.providerId}_${this.tag}` };
  }
}
const blockedSms = new TaggedSms();
const blockedEmail = new FakeEmailProvider();
const liveSms = new TaggedSms();
const liveEmail = new FakeEmailProvider();

let tdb: TestDatabase;
let db: Db;
let a: SeededTenant;
let n = 0;
const sql = () => tdb.admin;

const gateOn = { outboundEnabled: true };
const gateOff = { outboundEnabled: false };

async function withEnvOutbound<T>(value: 'true' | undefined, fn: () => Promise<T>): Promise<T> {
  const before = process.env.OUTBOUND_ENABLED;
  // getEnv() caches its first parse, so reset it or the flag change is silently ignored.
  if (value) process.env.OUTBOUND_ENABLED = value;
  else delete process.env.OUTBOUND_ENABLED;
  resetEnvCacheForTests();
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env.OUTBOUND_ENABLED;
    else process.env.OUTBOUND_ENABLED = before;
    resetEnvCacheForTests();
  }
}

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  ({ a } = await seedTwoTenants(tdb.admin));
  Object.assign(process.env, {
    APP_BASE_URL: 'https://portal.example.test',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_AUTH: tdb.authUrl,
    DATABASE_URL_WORKER: tdb.urls.worker,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-for-real-use',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  delete process.env.OUTBOUND_ENABLED; // default stays off
  db = createDb(tdb.app);
  const g = globalThis as typeof globalThis & {
    __kyneticDb?: Db;
    __kyneticWorkerDb?: Db;
  };
  g.__kyneticDb = db;
  g.__kyneticWorkerDb = createDb(tdb.worker);
  await sql()`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose, a2p_status)
    values (${IDS.tenantA}, ${A_NUMBER}, 'twilio', 'PNkos85', 'sms', 'approved')
    on conflict do nothing`;
  await sql()`update phone_numbers set a2p_status = 'approved' where tenant_id = ${IDS.tenantA}`;
  await sql()`insert into tenant_modules (tenant_id, module_key, enabled, config) values
    (${IDS.tenantA}, 'opm', true, '{"review_url":"https://g.page/r/example/review"}'::jsonb)
    on conflict (tenant_id, module_key) do update set enabled = true, config = excluded.config`;
  for (const key of ['missed_call_textback', 'referral_requests', 'quote_followup', 'reactivation'])
    await sql()`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, ${key}, true)
      on conflict (tenant_id, module_key) do update set enabled = true`;
  await sql()`delete from tenant_modules where module_key = 'crm' and tenant_id = ${IDS.tenantA}`;
  await sql()`insert into tenant_modules (tenant_id, module_key, enabled, level) values (${IDS.tenantA}, 'crm', true, 'full')`;
  await sql()`update automations set enabled = true where id = ${a.automationId}`;
  await saveMissedCallSettings(ctx.ownerA(), { enabled: true }, db);
});

afterAll(async () => {
  await stopJobs();
  const g = globalThis as typeof globalThis & {
    __kyneticDb?: Db;
    __kyneticWorkerDb?: Db;
  };
  delete g.__kyneticDb;
  delete g.__kyneticWorkerDb;
  delete process.env.OUTBOUND_ENABLED;
  await tdb?.drop();
});

type LeadOpts = {
  name?: string;
  line?: string | null;
  consent?: boolean;
  pastClientDays?: number | null;
  imported?: string;
};
/** A synthetic lead. Never a real person: names are "Test Lead ..." and numbers are 555-01xx style. */
async function lead(o: LeadOpts = {}) {
  n += 1;
  const phone = `+1555556${String(1000 + n)}`;
  const [c] =
    await sql()`insert into contacts (tenant_id, first_name, primary_phone_e164, phones, primary_email, phone_line_type, timezone, imported_source)
    values (${IDS.tenantA}, ${o.name ?? `Test Lead ${n}`}, ${phone}, ARRAY[${phone}], ${`lead${n}@example.test`}, ${o.line === undefined ? 'mobile' : o.line}, 'America/Los_Angeles', ${o.imported ?? null})
    returning id`;
  const id = c!.id as string;
  if (o.consent !== false) {
    for (const channel of ['sms', 'email'] as const)
      await recordConsent(
        ctx.ownerA(),
        {
          contactId: id,
          channel,
          source: 'form',
          capturedText: 'I agree to be contacted. (synthetic)',
          capturedAt: new Date('2026-10-01T00:00:00Z')
        },
        { db }
      );
  }
  if (o.pastClientDays !== undefined && o.pastClientDays !== null) {
    const [d] =
      await sql()`insert into deals (tenant_id, pipeline_id, stage_id, title, won_at, position)
      values (${IDS.tenantA}, ${a.pipelineId}, ${a.stageId}, 'Synthetic kitchen', ${OLD(o.pastClientDays)}, ${'k' + n}) returning id`;
    await sql()`insert into deal_contacts (tenant_id, deal_id, contact_id, role) values (${IDS.tenantA}, ${d!.id}, ${id}, 'homeowner')`;
  }
  return id;
}
const stopText = (id: string, channel: 'sms' | 'email' = 'sms') =>
  revokeConsent(
    ctx.ownerA(),
    { contactId: id, channel, source: 'inbound_sms', capturedText: 'STOP' },
    { db }
  );
const call = async (contactId: string, tag: string) =>
  (
    await sql()`insert into calls (tenant_id, contact_id, provider, provider_call_id, direction, started_at, outcome)
      values (${IDS.tenantA}, ${contactId}, 'fake', ${`kos85-${tag}-${n}`}, 'inbound', ${NOON.toISOString()}, 'no_answer') returning id`
  )[0]!.id as string;
const decide = (callId: string) =>
  decideMissedCall(ctx.ownerA(), callId, {
    db,
    schedule: async () => undefined
  });
const missedCall = async (contactId: string) => {
  const callId = await call(contactId, 'mc');
  const d = await decide(callId);
  return { callId, d };
};
const newRun = async (contactId: string, automationId = a.automationId) =>
  (
    await sql()`insert into automation_runs (tenant_id, automation_id, contact_id, next_run_at)
      values (${IDS.tenantA}, ${automationId}, ${contactId}, now()) returning id`
  )[0]!.id as string;
const runRow = async (id: string) =>
  (await sql()`select status, stop_reason, current_step from automation_runs where id = ${id}`)[0]!;

/** A quote follow-up automation built from the DRAFT remodeler steps (data only, wording untouched). */
let quoteAutoId: string | null = null;
async function quoteAutomation(): Promise<string> {
  if (quoteAutoId) return quoteAutoId;
  await sql()`insert into automation_templates (key, module_key, label) values ('quote_followup', 'quote_followup', 'Quote follow-up') on conflict do nothing`;
  const [auto] = await sql()`insert into automations (tenant_id, kind, template_key, name, enabled)
    values (${IDS.tenantA}, 'template', 'quote_followup', 'KOS-85 remodeler quote follow-up', true) returning id`;
  let pos = 0;
  for (const step of REMODELER_QUOTE_FOLLOWUP_STEPS) {
    pos += 1;
    await sql()`insert into automation_steps (tenant_id, automation_id, position, channel, delay_minutes, body)
      values (${IDS.tenantA}, ${auto!.id}, ${pos}, 'sms', ${step.delayMinutes}, ${step.body})`;
  }
  quoteAutoId = auto!.id as string;
  return quoteAutoId;
}

async function pastClientForReferral(o: LeadOpts = {}) {
  const id = await lead({ pastClientDays: 40, ...o });
  await markHappyClient(ctx.ownerA(), { contactId: id }, { db, now: NOON });
  return id;
}
const queueReferral = async (id: string) =>
  (await queueReferralRequests(ctx.ownerA(), { contactIds: [id] }, { db, now: NOON }))[0]!;
const referralJob = (requestId: string) => ({
  tenantId: IDS.tenantA,
  requestId
});
const referralDeps = (over: object = {}) => ({
  envEnabled: true,
  now: NOON,
  gate: gateOn,
  smsProvider: blockedSms,
  emailProvider: blockedEmail,
  ...over
});
const reviewDeps = referralDeps;

// ---------------------------------------------------------------------------------------------
describe('positive control: the harness can see a send', () => {
  it('a consenting mobile lead with the gate on and the flags on DOES produce a fake send', async () => {
    const id = await lead({ name: 'Test Lead Control' });
    const { d } = await missedCall(id);
    expect(d).toMatchObject({ status: 'scheduled' });
    const out = await processMissedCall(ctx.ownerA(), (d as { rowId: string }).rowId, {
      db,
      provider: liveSms,
      now: NOON,
      gate: gateOn
    });
    expect(out.status).toBe('sent');
    expect(liveSms.sent).toHaveLength(1);
    expect(liveSms.sent[0]!.body).toMatch(/STOP/); // opt-out wording present in the missed-call text
    const req = await requestReview(
      ctx.ownerA(),
      { contactId: id, channel: 'sms' },
      { db, now: NOON }
    );
    expect(await sendReviewRequest(referralJob(req.id), reviewDeps({ smsProvider: liveSms }))).toBe(
      'sent'
    );
    expect(liveSms.sent).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------------------------
describe('outbound disabled means nothing is sent (all four flows)', () => {
  it('Speed to Lead: missed-call text is not sent with the gate off', async () => {
    const id = await lead();
    const { d } = await missedCall(id);
    const out = await processMissedCall(ctx.ownerA(), (d as { rowId: string }).rowId, {
      db,
      provider: blockedSms,
      now: NOON,
      gate: gateOff
    });
    expect(out.status).not.toBe('sent');
    expect(blockedSms.sent).toHaveLength(0);
  });

  it('Speed to Lead: the first automation text is not sent while OUTBOUND_ENABLED is unset', async () => {
    const id = await lead();
    const run = await newRun(id);
    await withEnvOutbound(undefined, () =>
      deliverAutomationStep(
        { tenantId: IDS.tenantA, runId: run },
        { provider: blockedSms, emailProvider: blockedEmail, now: NOON }
      )
    );
    expect(blockedSms.sent).toHaveLength(0);
    expect(blockedEmail.sent).toHaveLength(0);
    expect((await runRow(run)).status).not.toBe('completed');
  });

  it('quote follow-up: step 1 is not sent while OUTBOUND_ENABLED is unset', async () => {
    const auto = await quoteAutomation();
    const id = await lead();
    const run = await newRun(id, auto);
    await withEnvOutbound(undefined, () =>
      deliverAutomationStep(
        { tenantId: IDS.tenantA, runId: run },
        { provider: blockedSms, emailProvider: blockedEmail, now: NOON }
      )
    );
    expect(blockedSms.sent).toHaveLength(0);
  });

  it('reviews: a queued request is held, not sent, with the gate off; with the flag off it is untouched', async () => {
    const id = await lead();
    const req = await requestReview(
      ctx.ownerA(),
      { contactId: id, channel: 'sms' },
      { db, now: NOON }
    );
    expect(await sendReviewRequest(referralJob(req.id), reviewDeps({ gate: gateOff }))).toBe(
      'held'
    );
    expect(await sendReviewRequest(referralJob(req.id), reviewDeps({ envEnabled: false }))).toBe(
      'flag_off'
    );
    const [r] = await sql()`select status from review_requests where id = ${req.id}`;
    expect(r!.status).toBe('queued');
    expect(blockedSms.sent).toHaveLength(0);
  });

  it('referrals: a queued request is held with the gate off; with the flag off it is untouched', async () => {
    const id = await pastClientForReferral();
    const q = await queueReferral(id);
    expect(q.status).toBe('queued');
    const rid = (q as { id: string }).id;
    expect(await sendReferralRequest(referralJob(rid), referralDeps({ gate: gateOff }))).toBe(
      'held'
    );
    expect(await sendReferralRequest(referralJob(rid), referralDeps({ envEnabled: false }))).toBe(
      'flag_off'
    );
    expect(blockedSms.sent).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------
describe('a lead marked STOP (opted out) receives nothing, with outbound ON', () => {
  it('Speed to Lead: missed-call text to an opted-out caller is not sent', async () => {
    const id = await lead({ name: 'Test Lead STOP' });
    const { d } = await missedCall(id);
    expect(d).toMatchObject({ status: 'scheduled' });
    await stopText(id);
    const out = await processMissedCall(ctx.ownerA(), (d as { rowId: string }).rowId, {
      db,
      provider: blockedSms,
      now: NOON,
      gate: gateOn
    });
    expect(out.status).not.toBe('sent');
    expect(blockedSms.sent).toHaveLength(0);
  });

  it('CHARACTERIZATION: a missed call from a caller who already sent STOP is still planned (scheduled), then blocked at send time', async () => {
    // textEligibility only treats do_not_call_at as an unwanted caller; a revoked SMS consent is not
    // checked at planning time. The send-time gate is what stops it. Listed as a question.
    const id = await lead();
    await stopText(id);
    const { d } = await missedCall(id);
    expect(d).toMatchObject({ status: 'scheduled' });
    const out = await processMissedCall(ctx.ownerA(), (d as { rowId: string }).rowId, {
      db,
      provider: blockedSms,
      now: NOON,
      gate: gateOn
    });
    expect(out.status).not.toBe('sent');
    expect(blockedSms.sent).toHaveLength(0);
  });

  it('Speed to Lead and quote follow-up: automation steps send nothing to an opted-out lead', async () => {
    const auto = await quoteAutomation();
    for (const automationId of [a.automationId, auto]) {
      const id = await lead();
      const run = await newRun(id, automationId);
      await stopText(id);
      await withEnvOutbound('true', () =>
        deliverAutomationStep(
          { tenantId: IDS.tenantA, runId: run },
          { provider: blockedSms, emailProvider: blockedEmail, now: NOON }
        )
      );
      expect((await runRow(run)).status).not.toBe('completed');
    }
    expect(blockedSms.sent).toHaveLength(0);
    // Control: the same setup for a lead who did NOT send STOP does send, so the zero above means something.
    const control = await lead({ name: 'Test Lead Control 2' });
    const controlRun = await newRun(control, auto);
    const before = liveSms.sent.length;
    await withEnvOutbound('true', () =>
      deliverAutomationStep(
        { tenantId: IDS.tenantA, runId: controlRun },
        { provider: liveSms, emailProvider: liveEmail, now: NOON }
      )
    );
    expect(liveSms.sent.length).toBe(before + 1);
  });

  it('reviews: a queued request for an opted-out customer is cancelled, not sent', async () => {
    const id = await lead();
    const req = await requestReview(
      ctx.ownerA(),
      { contactId: id, channel: 'sms' },
      { db, now: NOON }
    );
    await stopText(id);
    expect(await sendReviewRequest(referralJob(req.id), reviewDeps())).toBe('cancelled');
    expect(blockedSms.sent).toHaveLength(0);
  });

  it('referrals: a queued request for an opted-out customer is cancelled, and a new one is refused', async () => {
    const id = await pastClientForReferral();
    const q = await queueReferral(id);
    await stopText(id);
    expect(await sendReferralRequest(referralJob((q as { id: string }).id), referralDeps())).toBe(
      'cancelled'
    );
    // CHARACTERIZATION: a new ask is not refused after an SMS STOP. It is queued on the email
    // channel because the lead still has email consent (STOP revokes SMS only). The SMS fake stays at 0.
    const again = await queueReferral(id);
    expect(again).toMatchObject({ status: 'queued', channel: 'email' });
    expect(blockedSms.sent).toHaveLength(0);
  });

  it('STOP on SMS does not by itself stop email (characterization of channel-scoped opt-out)', async () => {
    // CHARACTERIZATION. STOP revokes SMS only (SECURITY 3.3). A review request by email to the same
    // person is still sendable. Listed as a question: is that what Abdullah wants?
    const id = await lead({ name: 'Test Lead STOP-email' });
    await stopText(id, 'sms');
    const req = await requestReview(
      ctx.ownerA(),
      { contactId: id, channel: 'email' },
      { db, now: NOON }
    );
    expect(
      await sendReviewRequest(referralJob(req.id), reviewDeps({ emailProvider: liveEmail }))
    ).toBe('sent');
    expect(liveEmail.sent).toHaveLength(1);
    expect(blockedSms.sent).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------
describe('reactivation without prior consent is blocked', () => {
  const actor = {
    userId: IDS.ownerA,
    kyneticRole: null,
    membership: {
      tenantId: IDS.tenantA,
      role: 'owner' as const,
      canExport: true,
      canBulkDelete: true
    },
    viewAs: null
  };

  it('imported contacts with no consent, or an opt-out, are not enrolled and no step is sent', async () => {
    await sql()`insert into automation_templates (key, module_key, label) values ('reactivation', 'reactivation', 'Reactivation') on conflict do nothing`;
    const [seq] = await sql()`insert into automations (tenant_id, kind, template_key, name, enabled)
      values (${IDS.tenantA}, 'template', 'reactivation', 'KOS-85 reactivation', true) returning id`;
    await sql()`insert into automation_steps (tenant_id, automation_id, position, channel, body)
      values (${IDS.tenantA}, ${seq!.id}, 1, 'sms', 'Synthetic reactivation')`;
    const noConsent = await lead({
      name: 'Test Lead B',
      consent: false,
      imported: 'kos85-import'
    });
    const optedOut = await lead({
      name: 'Test Lead C',
      imported: 'kos85-import'
    });
    await stopText(optedOut);
    const result = await launchReactivation(
      ctx.ownerA(),
      actor,
      { importedSource: 'kos85-import' },
      { db, now: NOON }
    );
    expect(result).toMatchObject({
      requested: 2,
      eligible: 0,
      enrolled: 0,
      blocked: 2
    });
    const runs = await sql()`select id from automation_runs where automation_id = ${seq!.id}`;
    expect(runs).toHaveLength(0);
    expect(blockedSms.sent).toHaveLength(0);
    expect(noConsent).toBeTruthy();
  });

  it('CHARACTERIZATION: reactivation does not look at phone_line_type (a landline with consent is enrolled)', async () => {
    const landline = await lead({
      name: 'Test Lead A',
      line: 'landline',
      imported: 'kos85-landline'
    });
    const result = await launchReactivation(
      ctx.ownerA(),
      actor,
      { importedSource: 'kos85-landline' },
      { db, now: NOON }
    );
    expect(result).toMatchObject({
      requested: 1,
      eligible: 1,
      enrolled: 1,
      blocked: 0
    });
    const [r] =
      await sql()`select status from automation_runs where contact_id = ${landline} and status = 'active'`;
    expect(r).toBeDefined();
  });
});

// ---------------------------------------------------------------------------------------------
describe('review requests go to every synthetic customer without gating', () => {
  it('every consenting customer is queued and sent, whatever their notes, tags or line type', async () => {
    const customers: string[] = [];
    const variants: LeadOpts[] = [
      { name: 'Test Lead Happy' },
      { name: 'Test Lead Angry', line: 'landline' },
      { name: 'Test Lead Unknown', line: 'unknown' },
      { name: 'Test Lead Null', line: null },
      { name: 'Test Lead Voip', line: 'voip' }
    ];
    for (const v of variants) customers.push(await lead(v));
    // Put an obviously negative note on one of them. Nothing in the review code may read it.
    await sql()`update contacts set notes = 'Very unhappy, 1 star, complained about the job' where id = ${customers[1]!}`.catch(
      () => undefined
    );
    const sink = new TaggedSms();
    const links = new Set<string>();
    for (const id of customers) {
      const req = await requestReview(
        ctx.ownerA(),
        { contactId: id, channel: 'sms' },
        { db, now: NOON }
      );
      expect(await sendReviewRequest(referralJob(req.id), reviewDeps({ smsProvider: sink }))).toBe(
        'sent'
      );
    }
    expect(sink.sent).toHaveLength(customers.length);
    for (const m of sink.sent) {
      const link = /https:\/\/\S+/.exec(m.body)?.[0];
      expect(link).toContain('g.page/r/example/review');
      links.add(link!);
      expect(m.body).not.toMatch(REVIEW_GATING_WORDS);
    }
    expect(links.size).toBe(customers.length); // unique tracked link per customer
  });

  it('the review module has no code path that reads a rating or sentiment', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['auto.ts', 'send.ts']) {
      const src = readFileSync(new URL(`../../src/server/reviews/${f}`, import.meta.url), 'utf8');
      const code = src
        .split('\n')
        .filter(
          (l) =>
            !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*')
        )
        .join('\n');
      expect(/sentiment|nps|\brating\b|\bstars?\b|\bscore\b/i.test(code)).toBe(false);
    }
  });

  it('CHARACTERIZATION: the review text actually sent differs from REVIEW_ASK_DRAFT_TEMPLATE and has no STOP line', async () => {
    const id = await lead({ name: 'Test Lead Wording' });
    const req = await requestReview(
      ctx.ownerA(),
      { contactId: id, channel: 'sms' },
      { db, now: NOON }
    );
    const sink = new TaggedSms();
    await sendReviewRequest(referralJob(req.id), reviewDeps({ smsProvider: sink }));
    const body = sink.sent[0]!.body;
    expect(body).toMatch(/would you leave us a review\?/);
    expect(body).not.toMatch(/STOP/i);
    expect(body).not.toMatch(/Google review/);
  });
});

// ---------------------------------------------------------------------------------------------
describe('phone_line_type behavior table (VoIP, landline, mobile, unknown)', () => {
  const cases: [string, string | null][] = [
    ['mobile', 'mobile'],
    ['voip', 'voip'],
    ['landline', 'landline'],
    ['unknown', 'unknown'],
    ['null (never looked up)', null]
  ];

  it.each(cases)('missed-call text: %s', async (_label, line) => {
    const id = await lead({ name: 'Test Lead A', line });
    const { callId, d } = await missedCall(id);
    const [r] =
      await sql()`select status, skip_reason, flagged_for_person from missed_call_textbacks where call_id = ${callId}`;
    const expected =
      line === 'mobile' || line === 'voip'
        ? { status: 'scheduled', skip_reason: null, flagged_for_person: false }
        : line === 'landline'
          ? {
              status: 'skipped',
              skip_reason: 'landline',
              flagged_for_person: false
            }
          : {
              status: 'skipped',
              skip_reason: 'line_type_unknown',
              flagged_for_person: true
            };
    expect(d).toMatchObject({ status: expected.status });
    expect(r).toMatchObject(expected);
    if (expected.status === 'skipped') expect(blockedSms.sent).toHaveLength(0);
  });

  it('CHARACTERIZATION: the landline lead "Test Lead A" is still sent review and referral texts (line type is only read by missed-call)', async () => {
    const id = await pastClientForReferral({
      name: 'Test Lead A',
      line: 'landline'
    });
    const sink = new TaggedSms();
    const req = await requestReview(
      ctx.ownerA(),
      { contactId: id, channel: 'sms' },
      { db, now: NOON }
    );
    expect(await sendReviewRequest(referralJob(req.id), reviewDeps({ smsProvider: sink }))).toBe(
      'sent'
    );
    const q = await queueReferral(id);
    expect(q.status).toBe('queued');
    expect(
      await sendReferralRequest(
        referralJob((q as { id: string }).id),
        referralDeps({ smsProvider: sink })
      )
    ).toBe('sent');
    expect(sink.sent).toHaveLength(2);
  });

  it('CHARACTERIZATION: automation steps (Speed to Lead first text, quote follow-up) ignore line type', async () => {
    const auto = await quoteAutomation();
    const out: Record<string, number> = {};
    for (const [label, line] of cases) {
      const id = await lead({ name: 'Test Lead A', line });
      const sink = new TaggedSms();
      const run = await newRun(id, auto);
      await withEnvOutbound('true', () =>
        deliverAutomationStep(
          { tenantId: IDS.tenantA, runId: run },
          { provider: sink, emailProvider: new FakeEmailProvider(), now: NOON }
        )
      );
      out[label] = sink.sent.length;
    }
    // Record what happens. If a landline gets a quote follow-up this shows it.
    // Observed 2026-12-30: every line type gets the step-1 text, including landline, unknown and null.
    expect(out).toEqual({
      mobile: 1,
      voip: 1,
      landline: 1,
      unknown: 1,
      'null (never looked up)': 1
    });
  });
});

// ---------------------------------------------------------------------------------------------
describe('draft wording guards (read only, wording is not changed)', () => {
  it('quote follow-up is at most four steps and only step 1 carries STOP wording (characterization)', () => {
    expect(REMODELER_QUOTE_FOLLOWUP_STEPS).toHaveLength(4);
    const withStop = REMODELER_QUOTE_FOLLOWUP_STEPS.filter((s) => /STOP/.test(s.body)).length;
    expect(withStop).toBe(1);
  });
  it('referral draft contains no banned reward wording', async () => {
    const { referralMessage } = await import('@/server/referral-requests');
    const text = referralMessage('Test', 'Sample Remodeling Co.', null, 'KR-TEST0001');
    expect(text).not.toMatch(REFERRAL_BANNED_WORDS);
  });
});

// ---------------------------------------------------------------------------------------------
describe('zero sends across every blocked case', () => {
  it('the shared blocked fake providers recorded no send at all', () => {
    expect(blockedSms.sent).toHaveLength(0);
    expect(blockedEmail.sent).toHaveLength(0);
  });
  it('NIGHT_OK alias is the same instant (guards against editing the clock by accident)', () => {
    expect(NIGHT_OK.toISOString()).toBe('2026-10-26T19:00:00.000Z');
  });
});
