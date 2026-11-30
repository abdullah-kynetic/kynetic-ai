import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { SHOP_QUOTE_FOLLOWUP_STEPS } from '@/server/automations/quote-followup-steps';
import { createDb } from '@/server/db/client';
import { moveDeal } from '@/server/deals';
import { stopJobs } from '@/server/jobs';
import { sendSms } from '@/server/messaging';
import { enrollInSequence } from '@/server/outbound';
import { askShopReviews, saveAwaySettings, sendAwaySummaryNow, sendBringBack } from '@/server/shop';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { seedShopPipeline } from '../helpers/shop';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
let opts: { db: ReturnType<typeof createDb> };
let stageIds: Record<string, string>;
let openDeal: string;
let pickedUpDeal: string;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  opts = { db: createDb(tdb.app) };
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32),
    OUTBOUND_ENABLED: 'false',
    REVIEW_REQUESTS_ENABLED: 'false',
    PROVIDER_MODE: 'stub'
  });
  const seeded = await seedShopPipeline(tdb.admin, IDS.tenantA, [
    { title: 'Bumper', stage: 'Quoted', customer: 'Ana Lopez', valueCents: 100_000 },
    {
      title: 'Hood',
      stage: 'Picked up',
      customer: 'Ben Carter',
      valueCents: 50_000,
      wonAt: new Date().toISOString()
    }
  ]);
  stageIds = seeded.stageIds;
  openDeal = seeded.dealIds[0]!;
  pickedUpDeal = seeded.dealIds[1]!;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values
    (${IDS.tenantA}, 'shop_ops', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  await tdb.admin`update contacts set primary_email = 'owner-a@example.test'
    where tenant_id = ${IDS.tenantA} and first_name = 'Ben'`;
});

afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

const messages = async () =>
  (await tdb.admin`select count(*)::int as n from messages where tenant_id = ${IDS.tenantA}`)[0]!.n;

const blocks = async (purpose: string) =>
  (
    await tdb.admin`select count(*)::int as n from activities
      where tenant_id = ${IDS.tenantA} and meta->>'purpose' = ${purpose}
        and summary like 'blocked:%'`
  )[0]!.n;

describe('shop sends stay inside the outbound gate', () => {
  it('a stage move records a blocked status text and writes no message', async () => {
    const before = await messages();
    await moveDeal(ctx.ownerA(), openDeal, { stageId: stageIds['Parts ordered']! }, opts);
    expect(await messages()).toBe(before);
    expect(await blocks('shop_job_status')).toBe(1);
  });

  it('a service-api move does not text', async () => {
    const beforeBlocks = await blocks('shop_job_status');
    const beforeMessages = await messages();
    await moveDeal(
      ctx.ownerA(),
      openDeal,
      { stageId: stageIds['In repair and paint']! },
      { ...opts, origin: 'service-api' }
    );
    expect(await blocks('shop_job_status')).toBe(beforeBlocks);
    expect(await messages()).toBe(beforeMessages);
  });

  it('bring-back send records a block and writes no message', async () => {
    const before = await messages();
    const [who] =
      await tdb.admin`select contact_id from deal_contacts where deal_id = ${pickedUpDeal}`;
    const result = await sendBringBack(ctx.ownerA(), who!.contact_id, opts);
    expect(result).toMatchObject({ status: 'blocked', reason: 'outbound_disabled' });
    expect(await messages()).toBe(before);
    expect(await blocks('shop_bring_back')).toBe(1);
  });

  it('ask for review does not look at stars and records a block', async () => {
    const before = await messages();
    const result = await askShopReviews(ctx.ownerA(), opts);
    expect(result.blocked).toBeGreaterThan(0);
    expect(await messages()).toBe(before);
    expect(await blocks('review_request')).toBeGreaterThan(0);
  });

  it('send summary now records a block for the owner contact and writes no message', async () => {
    const before = await messages();
    const result = await sendAwaySummaryNow(ctx.ownerA(), opts);
    expect(result).toMatchObject({ status: 'blocked', reason: 'outbound_disabled' });
    expect(await messages()).toBe(before);
    expect(await blocks('shop_away_summary')).toBe(1);
  });

  it('away mode is an extra deny when outbound is on, and the provider is not called', async () => {
    await saveAwaySettings(
      ctx.ownerA(),
      {
        enabled: true,
        from: '2026-12-01',
        until: '2026-12-05',
        dailySummary: true,
        alerts: { urgentCalls: true, quoteReplies: true, pickupsWaiting: false }
      },
      opts
    );
    const provider = new FakeSmsProvider();
    const [who] =
      await tdb.admin`select contact_id from deal_contacts where deal_id = ${pickedUpDeal}`;
    const result = await sendSms(
      ctx.ownerA(),
      {
        contactId: who!.contact_id,
        module: 'crm',
        body: 'Checking in. Reply STOP to opt out.',
        idempotencyKey: 'away-deny',
        purpose: 'shop_job_status'
      },
      { provider, gate: { outboundEnabled: true }, now: new Date('2026-12-03T18:00:00Z') }
    );
    expect(result).toMatchObject({ status: 'blocked', reason: 'shop_away' });
    expect(provider.sent).toHaveLength(0);
  });
});

describe('quote follow-up enrollment waits one hour', () => {
  it('schedules the first shop step an hour after Quoted', async () => {
    await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled)
      values (${IDS.tenantA}, 'quote_followup', true)
      on conflict (tenant_id, module_key) do update set enabled = true`;
    const [automation] = await tdb.admin`insert into automations
      (tenant_id, kind, template_key, name, enabled)
      values (${IDS.tenantA}, 'template', 'quote_followup', 'Quote follow-up', true)
      on conflict (tenant_id, template_key) where kind = 'template'
      do update set enabled = true returning id`;
    for (const [i, step] of SHOP_QUOTE_FOLLOWUP_STEPS.entries()) {
      await tdb.admin`insert into automation_steps
        (tenant_id, automation_id, position, channel, delay_minutes, body)
        values (${IDS.tenantA}, ${automation!.id}, ${i + 1}, 'sms', ${step.delayMinutes}, ${step.body})
        on conflict (automation_id, position) do update set delay_minutes = excluded.delay_minutes, body = excluded.body`;
    }
    const [who] = await tdb.admin`select contact_id from deal_contacts where deal_id = ${openDeal}`;
    const started = Date.now();
    const enrolled = await enrollInSequence(ctx.ownerA(), {
      contactId: who!.contact_id,
      sequenceKey: 'quote_followup'
    });
    expect(enrolled.status).toBe('enrolled');
    const [run] =
      await tdb.admin`select next_run_at from automation_runs where id = ${enrolled.status === 'enrolled' ? enrolled.runId : ''}`;
    const due = new Date(run!.next_run_at).getTime();
    expect(due).toBeGreaterThan(started + 59 * 60_000);
    expect(due).toBeLessThan(started + 61 * 60_000);
  });
});
