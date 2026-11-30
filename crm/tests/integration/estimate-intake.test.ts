import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { signLeadBody } from '@/server/leads';
import { ensureAutoBodyFields } from '@/server/shop/custom-fields';
import {
  handleEstimateIntake,
  ingestEstimate,
  issueEstimateWebhookSecret
} from '@/server/shop/estimates';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { seedShopPipeline } from '../helpers/shop';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { SAMPLE_ESTIMATES } from '../fixtures/estimates/samples';

let tdb: TestDatabase;
let opts: { db: ReturnType<typeof createDb>; enabled: true };
let workerDb: ReturnType<typeof createDb>;
let sentBefore: { messages: number; calls: number };
const sentNow = async () =>
  (
    await tdb.admin`select (select count(*) from messages)::int as messages,
      (select count(*) from calls)::int as calls`
  )[0]!;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  opts = { db: createDb(tdb.app), enabled: true };
  workerDb = createDb(tdb.worker);
  process.env.APP_BASE_URL = 'http://localhost:3000';
  process.env.DATABASE_URL = tdb.urls.app;
  process.env.DATABASE_URL_WORKER = tdb.urls.worker;
  process.env.DATABASE_URL_AUTH = tdb.authUrl;
  process.env.BETTER_AUTH_SECRET = 'x'.repeat(32);
  process.env.APP_ENCRYPTION_KEY = 'y'.repeat(32);
  await seedShopPipeline(tdb.admin, IDS.tenantA, []);
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'shop_ops', true)`;
  await ensureAutoBodyFields(ctx.ownerA(), opts);
  sentBefore = (await sentNow()) as typeof sentBefore;
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

const dealCount = async (key?: string) =>
  Number(
    (
      await tdb.admin`select count(*)::int as n from deals where tenant_id = ${IDS.tenantA}
        and imported_source = 'estimate_intake' ${key ? tdb.admin`and external_id = ${key}` : tdb.admin``}`
    )[0]!.n
  );

describe('estimate intake', () => {
  it('is off unless the flag is on', async () => {
    await expect(
      ingestEstimate(ctx.ownerA(), SAMPLE_ESTIMATES.insurance!, {
        db: opts.db,
        enabled: false
      })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await dealCount()).toBe(0);
  });

  it('lands an insurance estimate as a Quoted job with the shop fields', async () => {
    const r = await ingestEstimate(ctx.ownerA(), SAMPLE_ESTIMATES.insurance!, opts);
    expect(r).toMatchObject({
      created: true,
      updated: false,
      contactReused: false
    });
    const [d] = await tdb.admin`select d.*, s.name as stage from deals d
      join pipeline_stages s on s.id = d.stage_id where d.id = ${r.dealId}`;
    expect(d!.stage).toBe('Quoted');
    expect(d!.value_cents).toBe(482_550);
    expect(d!.external_id).toBe('EST-TEST-1001');
    expect(d!.custom).toMatchObject({
      payment_type: 'Insurance',
      insurer: 'Sample Mutual',
      claim_number: 'CLM-TEST-7781',
      estimate_amount: 482_550,
      vehicle_make: 'Honda',
      vehicle_year: 2019
    });
    const [c] = await tdb.admin`select primary_phone_e164 from contacts where id = ${r.contactId}`;
    expect(c!.primary_phone_e164).toBe('+12535550101');
  });

  it('marks out-of-pocket as Out-of-pocket, never cash', async () => {
    const r = await ingestEstimate(ctx.ownerA(), SAMPLE_ESTIMATES.outOfPocket!, opts);
    const [d] = await tdb.admin`select custom from deals where id = ${r.dealId}`;
    expect((d!.custom as Record<string, unknown>).payment_type).toBe('Out-of-pocket');
    expect(JSON.stringify(d!.custom).toLowerCase()).not.toContain('cash');
  });

  it('de-duplicates on the estimate number and updates the same job', async () => {
    const before = await dealCount();
    const again = await ingestEstimate(
      ctx.ownerA(),
      {
        ...SAMPLE_ESTIMATES.insurance!,
        estimateNumber: ' est-test-1001',
        totalCents: 500_000
      },
      opts
    );
    expect(again).toMatchObject({
      created: false,
      updated: true,
      contactReused: true
    });
    expect(await dealCount()).toBe(before);
    const [d] = await tdb.admin`select value_cents, custom from deals where id = ${again.dealId}`;
    expect(d!.value_cents).toBe(500_000);
    expect((d!.custom as Record<string, unknown>).estimate_amount).toBe(500_000);
  });

  it('falls back to the claim number and moves status without a second job', async () => {
    const first = await ingestEstimate(ctx.ownerA(), SAMPLE_ESTIMATES.claimOnly!, opts);
    const won = await ingestEstimate(
      ctx.ownerA(),
      {
        ...SAMPLE_ESTIMATES.claimOnly!,
        claimNumber: 'CLMTEST9',
        status: 'approved'
      },
      opts
    );
    expect(won.dealId).toBe(first.dealId);
    const [d] = await tdb.admin`select s.name as stage, d.won_at from deals d
      join pipeline_stages s on s.id = d.stage_id where d.id = ${first.dealId}`;
    expect(d!.stage).toBe('Picked up');
    expect(d!.won_at).not.toBeNull();
  });

  it('sends nothing: no message, call or queued job beyond event dispatch', async () => {
    expect(await sentNow()).toMatchObject(sentBefore);
  });

  it('refuses a tenant without shop_ops', async () => {
    await expect(
      ingestEstimate(ctx.ownerB(), SAMPLE_ESTIMATES.outOfPocket!, opts)
    ).rejects.toMatchObject({ name: 'ModuleDisabledError' });
  });
});

describe('estimate webhook', () => {
  const post = (
    body: unknown,
    secret: string,
    tenant = IDS.tenantA,
    ts = Math.floor(Date.now() / 1000)
  ) => {
    const raw = JSON.stringify(body);
    return handleEstimateIntake(
      new Request('http://localhost/api/hooks/estimates/x', {
        method: 'POST',
        headers: {
          'x-kynetic-timestamp': String(ts),
          'x-kynetic-signature': signLeadBody(secret, ts, raw),
          'x-forwarded-for': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`
        },
        body: raw
      }),
      tenant,
      { db: opts.db, workerDb, enabled: true }
    );
  };

  it('creates then updates a job from a signed request', async () => {
    const secret = await issueEstimateWebhookSecret(IDS.tenantA, {
      db: workerDb
    });
    const sample = {
      ...SAMPLE_ESTIMATES.outOfPocket!,
      estimateNumber: 'EST-HOOK-1'
    };
    const a = await post(sample, secret);
    expect((await a.json()).data.status).toBe('created');
    const b = await post({ ...sample, totalCents: 150_000 }, secret);
    expect((await b.json()).data.status).toBe('updated');
    expect(await dealCount('EST-HOOK-1')).toBe(1);
  });

  it('rejects a bad signature, a stale timestamp, and the flag being off', async () => {
    const secret = await issueEstimateWebhookSecret(IDS.tenantA, {
      db: workerDb
    });
    await expect(post(SAMPLE_ESTIMATES.outOfPocket, 'wrong-secret')).rejects.toMatchObject({
      code: 'UNAUTHENTICATED'
    });
    await expect(
      post(SAMPLE_ESTIMATES.outOfPocket, secret, IDS.tenantA, 1_000_000)
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(
      handleEstimateIntake(
        new Request('http://localhost/x', { method: 'POST', body: '{}' }),
        IDS.tenantA,
        {
          db: opts.db,
          workerDb,
          enabled: false
        }
      )
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
