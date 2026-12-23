import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setEmailProvider } from '@/server/adapters/email';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { deliverAutomationStep, registerAutomationSubscribers } from '@/server/automations/worker';
import { recordUnsubscribe } from '@/server/email/unsubscribe';
import { clearSubscribers, deliver, type EventEnvelope } from '@/server/events';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import {
  EmailStepError,
  runEmailStep,
  stepOutcome,
  sweepStuckQueuedSteps
} from '@/server/email/sequence-step';
import { saveTemplate } from '@/server/email/templates';
import { STARTERS } from '@/server/email/starters';
import { issueServiceToken } from '@/server/service-auth';
import { POST as postSend } from '@/app/api/service/messages/send/route';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-6-03: the email step, run by the portal's automation worker and by the gated HTTP send
// endpoint. Like service-send.test.ts, the test process opens the kill switch with an injected fake
// email provider (stub mode forbids OUTBOUND_ENABLED=true): every send lands in memory, nothing goes out.

let tdb: TestDatabase;
let db: Db;
let workerDb: Db;
const sysA = { tenantId: IDS.tenantA, role: 'system' as const };
const ownerA = () => ({
  tenantId: IDS.tenantA,
  userId: IDS.ownerA,
  role: 'owner' as const
});
const ownerB = () => ({
  tenantId: IDS.tenantB,
  userId: IDS.ownerB,
  role: 'owner' as const
});
let marketingTemplate = '';
let systemTemplate = '';
let templateB = '';
let senderB = '';
let automationId = '';
let n = 0;
let httpFake: FakeEmailProvider;
let fakeN = 0;
/** A fake whose provider ids stay unique across instances, as real provider ids are. */
class Fake extends FakeEmailProvider {
  private readonly prefix = `f${++fakeN}`;
  override async send(i: Parameters<FakeEmailProvider['send']>[0]) {
    const r = await super.send(i);
    return { providerId: `${this.prefix}_${r.providerId}` };
  }
}
let keyN = 0;

const env = (outbound: boolean) => {
  Object.assign(process.env, { OUTBOUND_ENABLED: outbound ? 'true' : 'false' });
  resetEnvCacheForTests();
};

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32),
    EMAIL_UNSUB_SECRET: 'u'.repeat(40),
    EMAIL_LINK_SECRET: 'k'.repeat(40),
    EMAIL_BROADCASTS_ENABLED: 'true',
    PROVIDER_MODE: 'live'
  });
  httpFake = new Fake();
  setEmailProvider(httpFake);
  env(true);
  db = createDb(tdb.app);
  workerDb = createDb(tdb.worker);
  const g = globalThis as typeof globalThis & {
    __kyneticDb?: Db;
    __kyneticWorkerDb?: Db;
  };
  g.__kyneticDb = db;
  g.__kyneticWorkerDb = workerDb;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values
    (${IDS.tenantA}, 'email_marketing', true), (${IDS.tenantB}, 'email_marketing', true),
    (${IDS.tenantA}, 'reactivation', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  const offer = STARTERS[1]!;
  marketingTemplate = (
    await saveTemplate(
      ownerA(),
      {
        name: 'Seq offer',
        kind: 'marketing',
        subject: offer.subject,
        blocks: offer.blocks
      },
      { db }
    )
  ).id;
  systemTemplate = (
    await saveTemplate(
      ownerA(),
      {
        name: 'Seq reminder',
        kind: 'system',
        subject: 'Your visit',
        blocks: [{ type: 'text', text: 'Hi {{first_name}}, see you soon.' }]
      },
      { db }
    )
  ).id;
  templateB = (
    await saveTemplate(
      ownerB(),
      {
        name: 'B offer',
        kind: 'marketing',
        subject: 'B',
        blocks: offer.blocks
      },
      { db }
    )
  ).id;
  const [sb] =
    await tdb.admin`select id from email_senders where tenant_id = ${IDS.tenantB} and stream = 'marketing'`;
  senderB = sb.id;
  await tdb.admin`insert into automation_templates (key, module_key, label)
    values ('reactivation', 'reactivation', 'Reactivation') on conflict do nothing`;
  const [auto] =
    await tdb.admin`insert into automations (tenant_id, kind, template_key, name, enabled)
    values (${IDS.tenantA}, 'template', 'reactivation', 'Email nurture', true) returning id`;
  automationId = auto.id;
  clearSubscribers();
  registerAutomationSubscribers();
  const step = (templateId: string) =>
    JSON.stringify({ templateId, stream: 'marketing', requireConsent: true });
  await tdb.admin`insert into automation_steps (tenant_id, automation_id, position, channel, delay_minutes, config)
    values (${IDS.tenantA}, ${automationId}, 1, 'email', 0, ${step(marketingTemplate)}::jsonb),
           (${IDS.tenantA}, ${automationId}, 2, 'email', 0, ${step(marketingTemplate)}::jsonb)`;
});
afterAll(async () => {
  clearSubscribers();
  setEmailProvider(undefined);
  await stopJobs();
  const g = globalThis as typeof globalThis & {
    __kyneticDb?: Db;
    __kyneticWorkerDb?: Db;
  };
  delete g.__kyneticDb;
  delete g.__kyneticWorkerDb;
  delete process.env.OUTBOUND_ENABLED;
  delete process.env.EMAIL_LINK_SECRET;
  process.env.PROVIDER_MODE = 'stub';
  resetEnvCacheForTests();
  await tdb?.drop();
});
beforeEach(() => env(true));

/** A tenant A contact with an email and, unless `consent` is false, recorded email consent. */
async function person(opts: { consent?: boolean } = {}) {
  n += 1;
  const email = `seq${n}@example.test`;
  const [c] =
    await tdb.admin`insert into contacts (tenant_id, first_name, last_name, primary_email, emails)
    values (${IDS.tenantA}, ${`Sam${n}`}, 'Seq', ${email}, ${[email]}) returning id`;
  if (opts.consent !== false) {
    await tdb.admin`insert into consents (tenant_id, contact_id, channel, kind, source)
      values (${IDS.tenantA}, ${c.id}, 'email', 'express_written', 'form')`;
  }
  return { id: c.id as string, email };
}
async function newRun(contactId: string) {
  const [r] =
    await tdb.admin`insert into automation_runs (tenant_id, automation_id, contact_id, next_run_at)
    values (${IDS.tenantA}, ${automationId}, ${contactId}, now() - interval '1 minute') returning id`;
  return r.id as string;
}
const sentFor = async (runId: string) =>
  (
    await tdb.admin`select count(*)::int as n from messages where automation_run_id = ${runId} and status = 'sent'`
  )[0].n as number;
const config = (over: Record<string, unknown> = {}) => ({
  templateId: marketingTemplate,
  stream: 'marketing',
  requireConsent: true,
  ...over
});

async function token() {
  return issueServiceToken(ctx.ownerA(), { label: 'seq', scopes: ['messages:send'] }, { db });
}
const post = (body: unknown, t: string, key: string | null = `seq-key-${keyN++}`) =>
  postSend(
    new Request('http://localhost/api/service/messages/send', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${t}`,
        ...(key ? { 'idempotency-key': key } : {})
      },
      body: JSON.stringify(body)
    })
  );
const stepBody = (contactId: string, runId: string, over: Record<string, unknown> = {}) => ({
  contactId,
  channel: 'email',
  templateId: marketingTemplate,
  stream: 'marketing',
  runId,
  stepKey: '1',
  module: 'reactivation',
  purpose: 'sequence',
  recipe: 'reactivation',
  ...over
});

describe('SPEC-6-03 email steps', () => {
  it('SPEC-6-03-A1: running the same step twice with one key sends one email', async () => {
    const p = await person();
    const runId = await newRun(p.id);
    const fake = new Fake();
    const input = {
      contactId: p.id,
      runId,
      stepKey: '1',
      config: config(),
      owningModule: 'reactivation' as const
    };
    const first = await runEmailStep(sysA, input, { provider: fake });
    const second = await runEmailStep(sysA, input, { provider: fake });
    expect(first).toMatchObject({
      decision: 'allowed',
      status: 'sent',
      replayed: false
    });
    expect(second).toMatchObject({
      status: 'sent',
      replayed: true,
      messageId: first.messageId
    });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]!.idempotencyKey).toBe(`${runId}:1`);
    expect(await sentFor(runId)).toBe(1);
    // the message is a marketing email: one-click unsubscribe, footer, tracked links, link map stored
    const m = fake.sent[0]!;
    expect(m.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(m.text).toContain('Unsubscribe: http://localhost:3000/u/');
    expect(m.html).toContain('http://localhost:3000/l/');
    expect(m.to).toBe(p.email);
    const [row] =
      await tdb.admin`select template_id, link_map, automation_step_key from messages where id = ${first.messageId}`;
    expect(row.template_id).toBe(marketingTemplate);
    expect(row.link_map).toEqual(['https://www.example.com']);
    // the unique index refuses a second row for the same run step outright
    await expect(
      tdb.admin`insert into messages (tenant_id, contact_id, channel, direction, actor_type, provider, status, from_address, to_address, body, automation_run_id, automation_step_key)
        values (${IDS.tenantA}, ${p.id}, 'email', 'outbound', 'automation', 'resend', 'queued', 'a@example.test', ${p.email}, 'x', ${runId}, '1')`
    ).rejects.toThrow(/messages_automation_step_key/);

    // a step another call is still sending is reported as in progress, never as sent
    const busyRun = await newRun(p.id);
    await tdb.admin`insert into messages (tenant_id, contact_id, channel, direction, actor_type, provider, status, from_address, to_address, body, automation_run_id, automation_step_key)
      values (${IDS.tenantA}, ${p.id}, 'email', 'outbound', 'automation', 'resend', 'queued', 'a@example.test', ${p.email}, 'x', ${busyRun}, '1')`;
    const busy = await runEmailStep(sysA, { ...input, runId: busyRun }, { provider: fake });
    expect(busy).toMatchObject({
      status: 'blocked',
      ruleCode: 'step_in_progress',
      replayed: true
    });
    expect(stepOutcome(busy).kind).toBe('retry');
    expect(fake.sent).toHaveLength(1);

    // KI-056 (S3-11): a row older than the limit is failed by the sweep; a fresh one is left alone
    const staleRun = await newRun(p.id);
    await tdb.admin`insert into messages (tenant_id, contact_id, channel, direction, actor_type, provider, status, from_address, to_address, body, automation_run_id, automation_step_key, created_at)
      values (${IDS.tenantA}, ${p.id}, 'email', 'outbound', 'automation', 'resend', 'queued', 'a@example.test', ${p.email}, 'x', ${staleRun}, '1', now() - interval '30 minutes')`;
    expect(await sweepStuckQueuedSteps({ db: workerDb })).toBe(1);
    const swept = await runEmailStep(sysA, { ...input, runId: staleRun }, { provider: fake });
    expect(swept).toMatchObject({ status: 'failed', errorCode: 'stuck_queued', replayed: true });
    expect(stepOutcome(swept).kind).toBe('fail');
    const stillBusy = await runEmailStep(sysA, { ...input, runId: busyRun }, { provider: fake });
    expect(stillBusy.ruleCode).toBe('step_in_progress');

    // any other duplicate-key error is a real failure, not a silent "already sent"
    // (a plain fake restarts its provider ids, so a second one repeats an id already saved)
    const first1 = await newRun(p.id);
    await runEmailStep(sysA, { ...input, runId: first1 }, { provider: new FakeEmailProvider() });
    const clashRun = await newRun(p.id);
    await expect(
      runEmailStep(sysA, { ...input, runId: clashRun }, { provider: new FakeEmailProvider() })
    ).rejects.toThrow(/messages_tenant_id_provider_provider_message_id_key|Failed query/);
  });

  it('SPEC-6-03-A2: an unsubscribe after step 1 cancels the run and step 2 sends nothing', async () => {
    const p = await person();
    const runId = await newRun(p.id);
    const fake = new Fake();
    await deliverAutomationStep({ tenantId: IDS.tenantA, runId }, { emailProvider: fake });
    expect(fake.sent).toHaveLength(1);
    expect(await sentFor(runId)).toBe(1);
    // the contact uses the unsubscribe link in that first email
    const link = /\/u\/([^\s]+)/.exec(fake.sent[0]!.text)?.[1];
    expect(link).toBeTruthy();
    expect(await recordUnsubscribe('u'.repeat(40), decodeURIComponent(link!))).toMatchObject({
      tenantId: IDS.tenantA
    });
    // the unsubscribe queued one exit event for this contact; delivering it cancels the run
    const jobs = await tdb.admin`select data from pgboss.job
      where name = 'event.dispatch' and data->>'name' = 'email.unsubscribed'
        and data->'payload'->>'contactId' = ${p.id}`;
    expect(jobs).toHaveLength(1);
    const ev = jobs[0]!.data as EventEnvelope;
    expect(await deliver(ev, 'automation-cancel-email.unsubscribed')).toBe('ran');
    const [run] =
      await tdb.admin`select status, stop_reason, next_run_at from automation_runs where id = ${runId}`;
    expect(run).toMatchObject({
      status: 'cancelled',
      stop_reason: 'unsubscribed',
      next_run_at: null
    });
    // the step 2 job still fires on schedule and finds nothing to send
    await deliverAutomationStep({ tenantId: IDS.tenantA, runId }, { emailProvider: fake });
    expect(fake.sent).toHaveLength(1);
    expect(await sentFor(runId)).toBe(1);
    // a repeat of the event is harmless
    expect(await deliver(ev, 'automation-cancel-email.unsubscribed')).toBe('ran');
  });

  it('SPEC-6-03-A3: a denied gate decision returns the rule code and sends nothing', async () => {
    const fake = new Fake();
    // no stored consent: the gate refuses, so a step can never be cold outreach
    const cold = await person({ consent: false });
    const r1 = await runEmailStep(
      sysA,
      {
        contactId: cold.id,
        runId: await newRun(cold.id),
        stepKey: '1',
        config: config(),
        owningModule: 'reactivation'
      },
      { provider: fake }
    );
    expect(r1).toMatchObject({
      decision: 'denied',
      status: 'blocked',
      ruleCode: 'no_consent',
      messageId: null
    });
    expect(r1.ruleVersion).toBeTruthy();
    expect(r1.reasonText).toBeTruthy();
    // the kill switch
    const p = await person();
    const r2 = await runEmailStep(
      sysA,
      {
        contactId: p.id,
        runId: await newRun(p.id),
        stepKey: '1',
        config: config(),
        owningModule: 'reactivation'
      },
      { provider: fake, gate: { outboundEnabled: false } }
    );
    expect(r2).toMatchObject({
      decision: 'denied',
      ruleCode: 'outbound_disabled'
    });
    // a marketing step to an address that unsubscribed
    await tdb.admin`insert into email_suppressions (tenant_id, address, reason, scope, source)
      values (${IDS.tenantA}, ${p.email}, 'unsubscribed', 'marketing', 'unsubscribe_link')`;
    const r3 = await runEmailStep(
      sysA,
      {
        contactId: p.id,
        runId: await newRun(p.id),
        stepKey: '1',
        config: config(),
        owningModule: 'reactivation'
      },
      { provider: fake }
    );
    expect(r3).toMatchObject({
      decision: 'denied',
      ruleCode: 'email_suppressed'
    });
    // a marketing-only unsubscribe never blocks a system-stream step (SPEC-6-04-A5)
    const r4 = await runEmailStep(
      sysA,
      {
        contactId: p.id,
        runId: await newRun(p.id),
        stepKey: '1',
        config: config({ templateId: systemTemplate, stream: 'system' }),
        owningModule: 'reactivation'
      },
      { provider: fake }
    );
    expect(r4).toMatchObject({ decision: 'allowed', status: 'sent' });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]!.text).not.toContain('Unsubscribe');
    // with the marketing flag off a marketing step is denied, not sent
    process.env.EMAIL_BROADCASTS_ENABLED = 'false';
    resetEnvCacheForTests();
    try {
      const q = await person();
      const r5 = await runEmailStep(
        sysA,
        {
          contactId: q.id,
          runId: await newRun(q.id),
          stepKey: '1',
          config: config(),
          owningModule: 'reactivation'
        },
        { provider: fake }
      );
      expect(r5).toMatchObject({
        decision: 'denied',
        ruleCode: 'email_marketing_off'
      });
    } finally {
      process.env.EMAIL_BROADCASTS_ENABLED = 'true';
      resetEnvCacheForTests();
    }
    expect(fake.sent).toHaveLength(1);
  });

  it('SPEC-6-03-A6: a step with another tenant template or sender is rejected and sends nothing', async () => {
    const fake = new Fake();
    const p = await person();
    const runId = await newRun(p.id);
    const base = {
      contactId: p.id,
      runId,
      stepKey: '1',
      owningModule: 'reactivation' as const
    };
    await expect(
      runEmailStep(sysA, { ...base, config: config({ templateId: templateB }) }, { provider: fake })
    ).rejects.toMatchObject({ code: 'TEMPLATE_NOT_FOUND' });
    await expect(
      runEmailStep(sysA, { ...base, config: config({ senderId: senderB }) }, { provider: fake })
    ).rejects.toMatchObject({ code: 'SENDER_NOT_VERIFIED' });
    await expect(
      runEmailStep(sysA, { ...base, config: config({ requireConsent: false }) }, { provider: fake })
    ).rejects.toBeInstanceOf(EmailStepError);
    expect(fake.sent).toHaveLength(0);
    expect(await sentFor(runId)).toBe(0);
    // over HTTP the same template id is a 404 and the sender a 400
    const t = await token();
    expect((await post(stepBody(p.id, runId, { templateId: templateB }), t.token)).status).toBe(
      404
    );
    const res = await post(stepBody(p.id, runId, { senderId: senderB }), t.token);
    expect(res.status).toBe(400);
    expect((await res.json()).error.fieldErrors).toEqual({
      senderId: ['SENDER_NOT_VERIFIED']
    });
    expect(await sentFor(runId)).toBe(0);
  });

  it('SPEC-6-03-A7: the same step config gives the same result from the worker and from the HTTP endpoint', async () => {
    const t = await token();
    const shape = (r: Record<string, unknown>) => ({
      decision: r.decision,
      status: r.status,
      reason: r.reason ?? r.ruleCode ?? null,
      ruleVersion: r.ruleVersion
    });

    // allowed: the portal engine runs step 1 of the run; n8n calls the endpoint for another run
    const viaWorker = await person();
    const runW = await newRun(viaWorker.id);
    const fake = new Fake();
    await deliverAutomationStep({ tenantId: IDS.tenantA, runId: runW }, { emailProvider: fake });
    const [mw] =
      await tdb.admin`select id, status from messages where automation_run_id = ${runW} and automation_step_key = '1'`;
    expect(mw.status).toBe('sent');
    const workerResult = await runEmailStep(
      sysA,
      {
        contactId: viaWorker.id,
        runId: runW,
        stepKey: '1',
        config: config(),
        owningModule: 'reactivation'
      },
      { provider: fake }
    );
    const viaHttp = await person();
    const runH = await newRun(viaHttp.id);
    const http = (await (await post(stepBody(viaHttp.id, runH), t.token)).json()).data;
    expect(shape(http)).toEqual({ ...shape(workerResult), status: 'sent' });
    expect(http).toMatchObject({
      decision: 'allowed',
      status: 'sent',
      replayed: false
    });
    expect(await sentFor(runH)).toBe(1);
    const [run] =
      await tdb.admin`select current_step, status from automation_runs where id = ${runW}`;
    expect(run).toMatchObject({ current_step: 2, status: 'active' });

    // denied: same contact without consent through both doors
    const cold = await person({ consent: false });
    const runC = await newRun(cold.id);
    await deliverAutomationStep({ tenantId: IDS.tenantA, runId: runC }, { emailProvider: fake });
    const [rc] =
      await tdb.admin`select status, stop_reason from automation_runs where id = ${runC}`;
    expect(rc).toMatchObject({
      status: 'cancelled',
      stop_reason: 'no_consent'
    });
    const direct = await runEmailStep(
      sysA,
      {
        contactId: cold.id,
        runId: runC,
        stepKey: '1',
        config: config(),
        owningModule: 'reactivation'
      },
      { provider: fake }
    );
    const deniedHttp = (await (await post(stepBody(cold.id, runC), t.token)).json()).data;
    expect(shape(deniedHttp)).toEqual(shape(direct));
    expect(deniedHttp).toMatchObject({
      decision: 'denied',
      reason: 'no_consent',
      status: 'blocked'
    });
    expect(await sentFor(runC)).toBe(0);
    // the HTTP replay of the allowed step returns the first result and sends nothing more
    const before = httpFake;
    const count = before.sent.length;
    const again = (await (await post(stepBody(viaHttp.id, runH), t.token)).json()).data;
    expect(again).toMatchObject({ status: 'sent', messageId: http.messageId });
    expect(before.sent.length).toBe(count);
  });

  it('SPEC-6-03-A4: a template step call with no idempotency key is rejected', async () => {
    const p = await person();
    const runId = await newRun(p.id);
    const t = await token();
    expect((await post(stepBody(p.id, runId), t.token, null)).status).toBe(400);
    // and with no runId or stepKey the body is invalid
    expect((await post(stepBody(p.id, runId, { stepKey: undefined }), t.token)).status).toBe(400);
    expect(await sentFor(runId)).toBe(0);
  });
});
