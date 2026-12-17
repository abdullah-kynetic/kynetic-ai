import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { reapRuns } from '@/server/runs/schedules';
import { issueServiceToken } from '@/server/service-auth';
import { POST as openRun } from '@/app/api/service/runs/route';
import { POST as reportRun } from '@/app/api/service/runs/[runId]/report/route';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
let db: Db;
let worker: Db;
let tokA: string;
let tokB: string;
let keyN = 0;
const hdr = (token: string) => ({
  authorization: `Bearer ${token}`,
  'content-type': 'application/json',
  'idempotency-key': `rl-key-${Date.now()}-${keyN++}`
});
const open = (body: unknown, token = tokA) =>
  openRun(
    new Request('http://localhost/api/service/runs', {
      method: 'POST',
      headers: hdr(token),
      body: JSON.stringify(body)
    })
  );
const report = (runId: string, body: unknown, token = tokA, raw?: string) =>
  reportRun(
    new Request(`http://localhost/api/service/runs/${runId}/report`, {
      method: 'POST',
      headers: hdr(token),
      body: raw ?? JSON.stringify(body)
    }),
    { params: Promise.resolve({ runId }) }
  );
const now = () => new Date().toISOString();
const rep = (over: Record<string, unknown> = {}) => ({
  externalRef: 'exec-1',
  recipe: 'quote_followup',
  settingsVersion: 2,
  status: 'running',
  startedAt: now(),
  steps: [{ seq: 1, name: 'Read settings', status: 'ok', startedAt: now() }],
  ...over
});
const stepCount = async (runId: string) =>
  (await tdb.admin`select count(*)::int as n from run_steps where run_id = ${runId}`)[0]!
    .n as number;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  db = createDb(tdb.app);
  worker = createDb(tdb.worker);
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  tokA = (await issueServiceToken(ctx.ownerA(), { label: 't', scopes: ['runs:write'] }, { db }))
    .token;
  tokB = (await issueServiceToken(ctx.ownerB(), { label: 't', scopes: ['runs:write'] }, { db }))
    .token;
});
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});

describe('SPEC-4-S1-04 run log-back', () => {
  it('SPEC-4-S1-04-A8: opens a run and is idempotent on the external ref; needs runs:write', async () => {
    const wrong = (
      await issueServiceToken(ctx.ownerA(), { label: 'x', scopes: ['notes:write'] }, { db })
    ).token;
    expect((await open({ recipe: 'quote_followup', externalRef: 'exec-1' }, wrong)).status).toBe(
      401
    );
    const first = await open({ recipe: 'quote_followup', externalRef: 'exec-1' });
    expect(first.status).toBe(201);
    const second = await open({ recipe: 'quote_followup', externalRef: 'exec-1' });
    expect(second.status).toBe(200);
    expect((await second.json()).data.runId).toBe((await first.json()).data.runId);
  });

  it('SPEC-4-S1-04-A1: a report adds steps; a repeat report adds nothing', async () => {
    const { data } = await (
      await open({ recipe: 'quote_followup', externalRef: 'exec-a1' })
    ).json();
    const r1 = await report(data.runId, rep({ externalRef: 'exec-a1' }));
    expect(r1.status).toBe(200);
    expect(await stepCount(data.runId)).toBe(1);
    expect((await report(data.runId, rep({ externalRef: 'exec-a1' }))).status).toBe(200);
    expect(await stepCount(data.runId)).toBe(1);
    const [row] =
      await tdb.admin`select recipe_key, settings_version from runs where id = ${data.runId}`;
    expect(row).toMatchObject({ recipe_key: 'quote_followup', settings_version: 2 });
  });

  it('SPEC-4-S1-04-A2/A7: an unknown or foreign run id is 404 and writes nothing', async () => {
    const { data } = await (
      await open({ recipe: 'quote_followup', externalRef: 'exec-a2' })
    ).json();
    expect((await report(data.runId, rep(), tokB)).status).toBe(404);
    expect(await stepCount(data.runId)).toBe(0);
    expect((await report('11111111-1111-4111-8111-111111111111', rep())).status).toBe(404);
    expect((await report('not-a-uuid', rep())).status).toBe(404);
  });

  it('SPEC-4-S1-04-A3: secrets and message bodies never persist in a stored step', async () => {
    const { data } = await (
      await open({ recipe: 'quote_followup', externalRef: 'exec-a3' })
    ).json();
    await report(
      data.runId,
      rep({
        steps: [
          {
            seq: 1,
            name: 'Call API',
            status: 'ok',
            startedAt: now(),
            input: { authorization: 'Bearer sk-live-SECRET123', body: 'Hello private text', n: 1 },
            output: { api_key: 'abc-SECRET-key', token: 'tok-SECRET' }
          }
        ]
      })
    );
    const [s] = await tdb.admin`select input, output from run_steps where run_id = ${data.runId}`;
    const stored = JSON.stringify(s);
    expect(stored).not.toContain('SECRET');
    expect(stored).not.toContain('Hello private text');
  });

  it('SPEC-4-S1-04-A4: status moves forward only and earlier steps cannot change', async () => {
    const { data } = await (
      await open({ recipe: 'quote_followup', externalRef: 'exec-a4' })
    ).json();
    await report(data.runId, rep({ status: 'running' }));
    const done = await report(data.runId, rep({ status: 'ok', endedAt: now() }));
    expect(done.status).toBe(200);
    expect((await report(data.runId, rep({ status: 'failed' }))).status).toBe(409);
    expect((await report(data.runId, rep({ status: 'running' }))).status).toBe(409);
    await report(
      data.runId,
      rep({
        status: 'ok',
        steps: [{ seq: 1, name: 'Rewritten', status: 'failed', startedAt: now() }]
      })
    );
    const [s] =
      await tdb.admin`select name, status from run_steps where run_id = ${data.runId} and seq = 1`;
    expect(s).toMatchObject({ name: 'Read settings', status: 'ok' });
    const [r] = await tdb.admin`select status from runs where id = ${data.runId}`;
    expect(r.status).toBe('ok');
  });

  it('SPEC-4-S1-04-A5: a silent n8n run is marked no_report by the reaper', async () => {
    const { data } = await (
      await open({ recipe: 'quote_followup', externalRef: 'exec-a5' })
    ).json();
    await tdb.admin`update runs set started_at = now() - interval '30 minutes' where id = ${data.runId}`;
    expect(await reapRuns({ db: worker })).toBeGreaterThan(0);
    const [r] = await tdb.admin`select status, error from runs where id = ${data.runId}`;
    expect(r).toMatchObject({ status: 'failed', error: 'no_report' });
  });

  it('SPEC-4-S1-04-A6: an oversize report is 413 and an oversize step too', async () => {
    const { data } = await (
      await open({ recipe: 'quote_followup', externalRef: 'exec-a6' })
    ).json();
    expect((await report(data.runId, null, tokA, 'x'.repeat(300 * 1024))).status).toBe(413);
    const bigStep = {
      seq: 1,
      name: 'big',
      status: 'ok',
      startedAt: now(),
      input: { v: 'y'.repeat(20_000) }
    };
    expect((await report(data.runId, rep({ steps: [bigStep] }))).status).toBe(413);
    expect(await stepCount(data.runId)).toBe(0);
  });

  it('SPEC-4-S1-04-A7: tenant B cannot open or see tenant A runs with the same external ref', async () => {
    const a = await (await open({ recipe: 'quote_followup', externalRef: 'shared-ref' })).json();
    const b = await (
      await open({ recipe: 'quote_followup', externalRef: 'shared-ref' }, tokB)
    ).json();
    expect(b.data.runId).not.toBe(a.data.runId);
    const [r] = await tdb.admin`select tenant_id from runs where id = ${b.data.runId}`;
    expect(r.tenant_id).toBe(IDS.tenantB);
  });
});
