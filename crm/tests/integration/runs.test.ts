import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDb } from '@/server/db/client';
import { enqueue, registerWorker, stopJobs } from '@/server/jobs';
import { withRun, currentCorrelationId } from '@/server/runs';
import { withSystem, withTenant } from '@/server/tenancy';
import {
  clearWebhookProcessors,
  ingestWebhook,
  processWebhookEvent,
  registerWebhookProcessor
} from '@/server/webhooks';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
let workerDb: ReturnType<typeof createDb>;

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true, jobQueues: { 'test.corr': {} } });
  await seedTwoTenants(db.admin);
  appDb = createDb(db.app);
  workerDb = createDb(db.worker);
  process.env.APP_BASE_URL = 'http://localhost:3000';
  process.env.DATABASE_URL = db.urls.app;
  process.env.DATABASE_URL_WORKER = db.urls.worker;
  process.env.DATABASE_URL_AUTH = db.authUrl;
  process.env.BETTER_AUTH_SECRET = 'x'.repeat(32);
  process.env.APP_ENCRYPTION_KEY = 'y'.repeat(32);
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});

async function until(check: () => Promise<boolean> | boolean, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out');
}

describe('SPEC-O1 run recorder', () => {
  it('SPEC-O1-A1 a failing webhook shows input, failing step, error and retry history', async () => {
    clearWebhookProcessors();
    registerWebhookProcessor('o1.fail', async () => {
      throw new Error('boom token=abc');
    });
    const res = await ingestWebhook(
      {
        source: 'o1.fail',
        externalId: 'e1',
        tenantId: IDS.tenantA,
        payload: { hello: 'x' },
        verify: () => true
      },
      { db: appDb }
    );
    await expect(processWebhookEvent(res.id!, { db: workerDb })).rejects.toThrow('boom');
    await expect(processWebhookEvent(res.id!, { db: workerDb })).rejects.toThrow('boom');
    const [run] = await db.admin`select * from runs where external_ref = ${res.id!}`;
    expect(run!.status).toBe('failed');
    expect(run!.attempt).toBe(2);
    expect(run!.error).toContain('boom');
    const steps =
      await db.admin`select * from run_steps where run_id = ${run!.id} order by attempt`;
    expect(steps.map((s) => s.status)).toEqual(['failed', 'failed']);
    expect(steps[0]!.input).toEqual({ hello: 'x' });
    const [ev] = await db.admin`select correlation_id from webhook_events where id = ${res.id!}`;
    expect(run!.correlation_id).toBe(ev!.correlation_id);
  });

  it('SPEC-O1-A2 and A11 one correlation id spans webhook and job; handler never sees _corr', async () => {
    let seen: Record<string, unknown> | null = null;
    let jobCorr: string | undefined;
    await registerWorker<Record<string, unknown>>(
      'test.corr',
      async (data) => {
        seen = data;
        jobCorr = currentCorrelationId();
      },
      { pollingIntervalSeconds: 0.5 }
    );
    let parentCorr = '';
    await withRun({ kind: 'runs.test', source: 'user', db: workerDb }, async (run) => {
      parentCorr = run.correlationId;
      await enqueue('test.corr', { n: 1 });
    });
    await until(() => seen !== null);
    expect(seen).toEqual({ n: 1 });
    expect(jobCorr).toBe(parentCorr);
    await until(async () => {
      const rows =
        await db.admin`select 1 from runs where correlation_id = ${parentCorr} and kind = 'job.test.corr' and status = 'ok'`;
      return rows.length === 1;
    });
    const all = await db.admin`select kind from runs where correlation_id = ${parentCorr}`;
    expect(all.map((r) => r.kind).sort()).toEqual(['job.test.corr', 'runs.test']);
  }, 30_000);

  it('SPEC-O1-A5 and A12 tenants and client roles only see what they may', async () => {
    await withRun(
      { kind: 'runs.test', source: 'user', tenantId: IDS.tenantA, db: workerDb },
      async () => {}
    );
    await withRun(
      { kind: 'runs.test.platform', source: 'user', tenantId: IDS.tenantA, db: workerDb },
      async () => {}
    );
    await withRun(
      { kind: 'runs.test', source: 'user', tenantId: IDS.tenantB, db: workerDb },
      async () => {}
    );
    const ctx = (tenantId: string, role: 'owner' | 'admin') => ({
      tenantId,
      role,
      userId: IDS.ownerA
    });
    const ownerA = await withTenant(
      ctx(IDS.tenantA, 'owner'),
      (tx) => tx.execute(sql`select kind, tenant_id from runs`),
      { db: appDb }
    );
    const rowsA = Array.from(ownerA) as { kind: string; tenant_id: string }[];
    expect(rowsA.length).toBeGreaterThan(0);
    expect(rowsA.every((r) => r.tenant_id === IDS.tenantA)).toBe(true);
    expect(rowsA.some((r) => r.kind === 'runs.test.platform')).toBe(false);
    const adminA = await withTenant(
      ctx(IDS.tenantA, 'admin'),
      (tx) => tx.execute(sql`select kind from runs where tenant_id = ${IDS.tenantA}`),
      { db: appDb }
    );
    expect(Array.from(adminA).some((r) => r.kind === 'runs.test.platform')).toBe(true);
    const steps = await withTenant(
      ctx(IDS.tenantB, 'owner'),
      (tx) =>
        tx.execute(
          sql`select 1 from run_steps rs join runs r on r.id = rs.run_id where r.tenant_id = ${IDS.tenantA}`
        ),
      { db: appDb }
    );
    expect(Array.from(steps)).toHaveLength(0);
  });

  it('SPEC-O1-A6 the app role cannot update or delete steps', async () => {
    await withRun({ kind: 'runs.test', source: 'user', tenantId: IDS.tenantA, db: workerDb }, (r) =>
      r.step('s', async () => 1)
    );
    await expect(db.app`update run_steps set name = 'x'`).rejects.toThrow(/permission denied/);
    await expect(db.app`delete from run_steps`).rejects.toThrow(/permission denied/);
    await expect(db.worker`delete from run_steps`).rejects.toThrow(/permission denied/);
  });

  it('SPEC-O1-A7 retention nulls payloads after 30 days and keeps headers', async () => {
    let id = '';
    await withRun(
      { kind: 'runs.test', source: 'user', tenantId: IDS.tenantA, db: workerDb },
      async (r) => {
        id = r.id;
        await r.step('keep', async () => ({ v: 1 }), { in: 1 });
      }
    );
    await db.admin`update run_steps set started_at = now() - interval '31 days' where run_id = ${id}`;
    await withSystem((tx) => tx.execute(sql`select runs_retention()`), { db: workerDb });
    const [s] =
      await db.admin`select input, output, payload_dropped_at from run_steps where run_id = ${id}`;
    expect(s!.input).toBeNull();
    expect(s!.output).toBeNull();
    expect(s!.payload_dropped_at).not.toBeNull();
    const [r] = await db.admin`select status, kind from runs where id = ${id}`;
    expect(r).toMatchObject({ status: 'ok', kind: 'runs.test' });
  });

  it('SPEC-O1-A8 a recorder failure does not fail the job', async () => {
    const out = await withRun(
      {
        kind: 'runs.test',
        source: 'user',
        tenantId: '99999999-9999-4999-8999-999999999999',
        db: workerDb
      },
      async (r) => r.step('s', async () => 'done')
    );
    expect(out).toBe('done');
  });

  it('SPEC-O1-A10 the reaper closes stale running runs as abandoned', async () => {
    const [row] =
      await db.admin`insert into runs (kind, source, correlation_id, started_at) values ('runs.test','job', gen_random_uuid(), now() - interval '20 minutes') returning id`;
    await withSystem((tx) => tx.execute(sql`select runs_reap()`), { db: workerDb });
    const [r] = await db.admin`select status, error from runs where id = ${row!.id}`;
    expect(r).toMatchObject({ status: 'failed', error: 'abandoned' });
  });
});

describe('SPEC-O1 follow-up: schedules and event correlation', () => {
  it('SPEC-O1-A7 purgeRuns keeps 30 days of detail for failed runs too and 13 months of headers', async () => {
    const { purgeRuns } = await import('@/server/runs/schedules');
    const [run] =
      await db.admin`insert into runs (kind, source, correlation_id, status, started_at) values ('runs.test','job', gen_random_uuid(), 'failed', now() - interval '40 days') returning id`;
    await db.admin`insert into run_steps (run_id, seq, name, status, input, started_at) values (${run!.id}, 1, 's', 'failed', '{"a":1}', now() - interval '40 days')`;
    const [old] =
      await db.admin`insert into runs (kind, source, correlation_id, started_at) values ('runs.test','job', gen_random_uuid(), now() - interval '14 months') returning id`;
    await purgeRuns({ db: workerDb });
    const [s] = await db.admin`select input from run_steps where run_id = ${run!.id}`;
    expect(s!.input).toBeNull();
    expect(await db.admin`select 1 from runs where id = ${run!.id}`).toHaveLength(1);
    expect(await db.admin`select 1 from runs where id = ${old!.id}`).toHaveLength(0);
  });

  it('SPEC-O1-A10 reapRuns closes stale runs', async () => {
    const { reapRuns } = await import('@/server/runs/schedules');
    const [row] =
      await db.admin`insert into runs (kind, source, correlation_id, started_at) values ('runs.test','job', gen_random_uuid(), now() - interval '30 minutes') returning id`;
    expect(await reapRuns({ db: workerDb })).toBeGreaterThan(0);
    const [r] = await db.admin`select status, error from runs where id = ${row!.id}`;
    expect(r).toMatchObject({ status: 'failed', error: 'abandoned' });
  });

  it('SPEC-O1-A2 an emitted event carries the correlation id to its subscriber', async () => {
    const { emitEvent, deliver, subscribe, clearSubscribers } = await import('@/server/events');
    clearSubscribers();
    let seen: string | undefined;
    subscribe('o1.evt', 'sub1', async () => void (seen = currentCorrelationId()));
    let corr = '';
    let env: Awaited<ReturnType<typeof emitEvent>> | undefined;
    await withRun({ kind: 'runs.test', source: 'user', db: workerDb }, async (run) => {
      corr = run.correlationId;
      await appDb.transaction(async (tx) => {
        env = await emitEvent(tx, {
          name: 'o1.evt',
          tenantId: IDS.tenantA,
          actor: { type: 'system' },
          payload: {}
        });
      });
    });
    expect(env!.correlationId).toBe(corr);
    await deliver(env!, 'sub1');
    expect(seen).toBe(corr);
  });
});
