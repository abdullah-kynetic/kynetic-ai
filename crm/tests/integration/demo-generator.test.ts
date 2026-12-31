import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const ENV = {
  DEMO_GENERATOR_ENABLED: true,
  DEMO_SHARE_LINKS_ENABLED: true,
  DEMO_WORKER_TOKEN: 'w'.repeat(40)
};
vi.mock('@/server/env', () => ({ getEnv: () => ENV }));

import { createDb, type Db } from '@/server/db/client';
import { parseBrandHtml, fallbackBrand } from '@/server/demo-generator/brand-pull';
import {
  cardsFromScanJson,
  manualCard,
  planBatch,
  type ProblemCard
} from '@/server/demo-generator/problem-card';
import { buildDemoOutputs } from '@/server/demo-generator/outputs';
import { customValuesSchema } from '@/server/demo-generator/custom-values';
import { parseShareKey, shareKey } from '@/server/demo-generator/share';
import * as store from '@/server/demo-generator/store';
import { handleWorker } from '@/server/demo-generator/worker-api';
import { withPlatform, withSystem } from '@/server/tenancy';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
let appDb: Db;
let workerDb: Db;
const USER = '11111111-1111-4111-8111-111111111111';
const AUTH = `Bearer ${ENV.DEMO_WORKER_TOKEN}`;
const brand = parseBrandHtml(
  readFileSync('tests/fixtures/demo-generator/sample-site.html', 'utf8'),
  readFileSync('tests/fixtures/demo-generator/sample-site.css', 'utf8'),
  'https://www.northstarkb.test/'
);
const staff = <T>(fn: (tx: Parameters<Parameters<typeof withPlatform>[1]>[0]) => Promise<T>) =>
  withPlatform({ userId: USER, role: 'admin' }, fn, { db: appDb });
const system = <T>(fn: (tx: Parameters<Parameters<typeof withSystem>[0]>[0]) => Promise<T>) =>
  withSystem(fn, { db: workerDb });
const card = (name: string, p: ProblemCard['mainProblem'] = 'P3'): ProblemCard => ({
  ...manualCard({
    name,
    website: `https://${name.toLowerCase().replace(/\W/g, '')}.test`,
    metro: 'dfw',
    mainProblem: p
  }),
  mainEvidence: 'Evidence text.',
  mainStrength: 'Strong',
  secondProblem: 'P4'
});
const worker = (action: string, body: unknown, now?: Date) =>
  handleWorker(action, body, AUTH, { db: workerDb, now });
const T0 = new Date('2026-12-25T12:00:00Z');
const days = (n: number) => new Date(T0.getTime() + n * 86_400_000);

beforeAll(async () => {
  tdb = await createTestDatabase();
  appDb = createDb(tdb.app);
  workerDb = createDb(tdb.worker);
});
afterAll(async () => {
  await tdb?.drop();
});

async function makeDemo(name: string, p: ProblemCard['mainProblem'] = 'P3') {
  return staff((tx) =>
    store.createDemo(tx, { card: card(name, p), brand, now: T0, ownerFirstName: 'Dana' })
  );
}
const clearQueue = () =>
  tdb.admin`update demo_build_jobs set status = 'done' where status in ('queued','running','waiting_for_reset')`;
async function runThrough(demoName: string, now = T0) {
  const claim = (await worker('claim', { worker: 't3' }, now)).body as {
    claimed: boolean;
    job?: { id: string };
    demo?: { businessName: string };
  };
  expect(claim.claimed).toBe(true);
  expect(claim.demo?.businessName).toBe(demoName);
  expect(
    (await worker('brand-check', { jobId: claim.job!.id, confidence: 'high', reason: 'ok' }, now))
      .status
  ).toBe(200);
  const [row] = await tdb.admin`select * from demo_clients where business_name = ${demoName}`;
  const outputs = buildDemoOutputs({
    card: row.problem_card,
    values: customValuesSchema.parse(row.custom_values),
    slug: row.slug
  });
  const res = await worker('outputs', { jobId: claim.job!.id, outputs, log: 'built' }, now);
  expect(res.status).toBe(200);
  return row;
}

describe('demo isolation from real clients', () => {
  it('demo clients have no tenant_id and never create a tenant, user or client row', async () => {
    const cols =
      await tdb.admin`select column_name from information_schema.columns where table_name in ('demo_clients','demo_views','demo_build_jobs','demo_notifications')`;
    expect(cols.map((c) => c.column_name)).not.toContain('tenant_id');
    const before = (
      await tdb.admin`select (select count(*) from tenants) as t, (select count(*) from users) as u`
    )[0];
    await makeDemo('Isolation Test Remodeling');
    const after = (
      await tdb.admin`select (select count(*) from tenants) as t, (select count(*) from users) as u`
    )[0];
    expect(after).toEqual(before);
    expect(
      (
        await tdb.admin`select count(*)::int as n from tenants where name ilike '%Isolation Test%' or slug ilike '%isolation%'`
      )[0].n
    ).toBe(0);
  });
  it('row level security: a client tenant, a signed-out connection and the app role without context see no demos', async () => {
    const asApp = await tdb.app.begin(
      async (sql) => (await sql`select count(*)::int as n from demo_clients`)[0].n
    );
    expect(asApp).toBe(0);
    const asTenant = await tdb.app.begin(async (sql) => {
      await sql`select set_config('app.tenant_id', '22222222-2222-4222-8222-222222222222', true), set_config('app.role', 'owner', true)`;
      return (await sql`select count(*)::int as n from demo_clients`)[0].n;
    });
    expect(asTenant).toBe(0);
    expect((await staff((tx) => store.listDemos(tx))).length).toBeGreaterThan(0);
    await expect(
      tdb.app.begin(
        async (sql) =>
          sql`insert into demo_clients (slug, share_token, business_name, website_url, metro, main_problem, expires_at) values ('abc', ${'a'.repeat(32)}, 'x', 'x.com', 'dfw', 'P1', now())`
      )
    ).rejects.toThrow();
  });
  it('nothing is ever hard-deleted by the app roles', async () => {
    await expect(
      tdb.app.begin(async (sql) => {
        await sql`select set_config('app.role','admin',true)`;
        await sql`delete from demo_clients`;
      })
    ).rejects.toThrow();
    await expect(
      tdb.worker.begin(async (sql) => {
        await sql`select set_config('app.role','system',true)`;
        await sql`delete from demo_build_jobs`;
      })
    ).rejects.toThrow();
  });
  it('refuses a Florida or Oklahoma business and AM-1 Roofing', async () => {
    for (const state of ['FL', 'OK']) {
      await expect(
        staff((tx) =>
          store.createDemo(tx, { card: { ...card(`Sunshine ${state} Builders`), state }, brand })
        )
      ).rejects.toThrow(/not allowed/);
    }
    await expect(
      staff((tx) => store.createDemo(tx, { card: card('AM-1 Roofing'), brand }))
    ).rejects.toThrow(/never a prospect/);
  });
});

describe('worker endpoints', () => {
  it('answer 401 without the token and 404 for an unknown action', async () => {
    expect((await handleWorker('claim', { worker: 'x' }, null, { db: workerDb })).status).toBe(401);
    expect(
      (await handleWorker('claim', { worker: 'x' }, 'Bearer wrong', { db: workerDb })).status
    ).toBe(401);
    expect((await worker('delete-everything', {})).status).toBe(404);
    expect((await worker('claim', {})).status).toBe(400);
  });
  it('run the whole job: claim, brand check, outputs, ready, and an in-app "Demo ready" notification', async () => {
    await clearQueue();
    await makeDemo('Happy Path Kitchens');
    const row = await runThrough('Happy Path Kitchens');
    const [after] = await tdb.admin`select status, outputs from demo_clients where id = ${row.id}`;
    expect(after.status).toBe('ready');
    expect(after.outputs.moduleKind).toBe('estimate_followup');
    const [n] =
      await tdb.admin`select * from demo_notifications where demo_id = ${row.id} and kind = 'demo_ready'`;
    expect(n.title).toBe('Demo ready: Happy Path Kitchens');
    expect(n.body).toContain(`/demo/${row.slug}-${row.share_token}`);
    expect(n.body).toContain(`/admin/demo-generator/${row.id}`);
    expect(n.body).toMatch(/Loom checklist/);
    const [job] = await tdb.admin`select status from demo_build_jobs where demo_id = ${row.id}`;
    expect(job.status).toBe('done');
  });
  it('refuse outputs that fail the guardrails or belong to another problem', async () => {
    await clearQueue();
    await makeDemo('Guardrail Homes');
    const claim = (await worker('claim', { worker: 't3' }, T0)).body as { job: { id: string } };
    await worker('brand-check', { jobId: claim.job.id, confidence: 'medium', reason: 'ok' }, T0);
    const [row] =
      await tdb.admin`select * from demo_clients where business_name = 'Guardrail Homes'`;
    const good = buildDemoOutputs({
      card: row.problem_card,
      values: customValuesSchema.parse(row.custom_values),
      slug: row.slug
    });
    const bad = await worker(
      'outputs',
      {
        jobId: claim.job.id,
        outputs: { ...good, loomScript: `${good.loomScript}\nMeet Maya, our assistant.` }
      },
      T0
    );
    expect(bad.status).toBe(400);
    const wrong = await worker(
      'outputs',
      { jobId: claim.job.id, outputs: { ...good, mainProblem: 'P1' } },
      T0
    );
    expect(wrong.status).toBe(400);
    expect(
      (await worker('outputs', { jobId: claim.job.id, outputs: { nonsense: true } }, T0)).status
    ).toBe(400);
    await worker('outputs', { jobId: claim.job.id, outputs: good }, T0);
  });
});

describe('queue', () => {
  it('runs one job at a time: a second claim gets nothing, and the database refuses a second running row', async () => {
    await tdb.admin`update demo_build_jobs set status = 'done' where status in ('queued','running','waiting_for_reset')`;
    const a = await makeDemo('Queue One Builders');
    const b = await makeDemo('Queue Two Builders');
    const first = (await worker('claim', { worker: 't3' }, T0)).body as {
      claimed: boolean;
      demo: { id: string };
    };
    expect(first.claimed).toBe(true);
    expect(first.demo.id).toBe(a.id);
    const second = (await worker('claim', { worker: 't3b' }, T0)).body as { claimed: boolean };
    expect(second.claimed).toBe(false);
    await expect(
      tdb.admin`update demo_build_jobs set status = 'running' where demo_id = ${b.id}`
    ).rejects.toThrow(/one_running/);
    await tdb.admin`update demo_build_jobs set status = 'done' where demo_id = ${a.id}`;
  });
  it('retries a failed build up to 3 attempts, then marks failed and notifies', async () => {
    await tdb.admin`update demo_build_jobs set status = 'done' where status in ('queued','running','waiting_for_reset')`;
    const d = await makeDemo('Retry Builders');
    let now = T0;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const claim = (await worker('claim', { worker: 't3' }, now)).body as {
        claimed: boolean;
        job: { id: string; attempt: number };
      };
      expect(claim.claimed).toBe(true);
      expect(claim.job.attempt).toBe(attempt);
      const fail = await worker('fail', { jobId: claim.job.id, error: `boom ${attempt}` }, now);
      expect(fail.status).toBe(200);
      now = new Date(now.getTime() + 60 * 60_000);
    }
    const [job] =
      await tdb.admin`select status, attempts from demo_build_jobs where demo_id = ${d.id}`;
    expect(job).toMatchObject({ status: 'failed', attempts: 3 });
    expect((await tdb.admin`select status from demo_clients where id = ${d.id}`)[0].status).toBe(
      'failed'
    );
    expect(
      (
        await tdb.admin`select count(*)::int as n from demo_notifications where demo_id = ${d.id} and kind = 'build_failed'`
      )[0].n
    ).toBe(1);
    expect(
      ((await worker('claim', { worker: 't3' }, now)).body as { claimed: boolean }).claimed
    ).toBe(false);
  });
  it('a usage limit marks waiting_for_reset with the reset time, or 30 minutes, keeps the attempt, and resumes later', async () => {
    await tdb.admin`update demo_build_jobs set status = 'done' where status in ('queued','running','waiting_for_reset')`;
    const d = await makeDemo('Limit Builders');
    const claim = (await worker('claim', { worker: 't3' }, T0)).body as { job: { id: string } };
    const reset = new Date(T0.getTime() + 3 * 3600_000).toISOString();
    expect((await worker('limit', { jobId: claim.job.id, resetAt: reset }, T0)).status).toBe(200);
    let [job] =
      await tdb.admin`select status, attempts, next_attempt_at from demo_build_jobs where demo_id = ${d.id}`;
    expect(job.status).toBe('waiting_for_reset');
    expect(job.attempts).toBe(0);
    expect(new Date(job.next_attempt_at).toISOString()).toBe(
      new Date(T0.getTime() + 3 * 3600_000 + 60_000).toISOString()
    );
    // not claimable before the reset, claimable after
    expect(
      (
        (await worker('claim', { worker: 't3' }, new Date(T0.getTime() + 3600_000))).body as {
          claimed: boolean;
        }
      ).claimed
    ).toBe(false);
    const again = (
      await worker('claim', { worker: 't3' }, new Date(T0.getTime() + 3 * 3600_000 + 120_000))
    ).body as { claimed: boolean; job: { id: string; attempt: number } };
    expect(again.claimed).toBe(true);
    expect(again.job.attempt).toBe(1);
    // an unknown reset waits 30 minutes
    const t1 = new Date(T0.getTime() + 4 * 3600_000);
    await worker('limit', { jobId: again.job.id }, t1);
    [job] = await tdb.admin`select next_attempt_at from demo_build_jobs where demo_id = ${d.id}`;
    expect(new Date(job.next_attempt_at).toISOString()).toBe(
      new Date(t1.getTime() + 30 * 60_000).toISOString()
    );
    expect(
      (
        await tdb.admin`select count(*)::int as n from demo_clients where id = ${d.id} and status = 'queued'`
      )[0].n
    ).toBe(1);
    await tdb.admin`update demo_build_jobs set status = 'done' where demo_id = ${d.id}`;
  });
  it('reclaims a running job whose worker stopped sending heartbeats', async () => {
    await tdb.admin`update demo_build_jobs set status = 'done' where status in ('queued','running','waiting_for_reset')`;
    const d = await makeDemo('Stalled Builders');
    const first = (await worker('claim', { worker: 't3' }, T0)).body as { job: { id: string } };
    expect(
      (
        (await worker('heartbeat', { jobId: first.job.id }, new Date(T0.getTime() + 5 * 60_000)))
          .body as { alive: boolean }
      ).alive
    ).toBe(true);
    const later = new Date(T0.getTime() + 60 * 60_000);
    // The stalled attempt counts as failed and is retried after the short back-off, never in parallel.
    expect(
      ((await worker('claim', { worker: 't3' }, later)).body as { claimed: boolean }).claimed
    ).toBe(false);
    expect(
      (await tdb.admin`select status, attempts from demo_build_jobs where demo_id = ${d.id}`)[0]
    ).toMatchObject({ status: 'queued', attempts: 1 });
    const next = (await worker('claim', { worker: 't3' }, new Date(later.getTime() + 6 * 60_000)))
      .body as { claimed: boolean; job: { attempt: number } };
    expect(next.claimed).toBe(true);
    expect(next.job.attempt).toBe(2);
    await tdb.admin`update demo_build_jobs set status = 'done' where demo_id = ${d.id}`;
  });
});

describe('automatic brand check routing in the queue', () => {
  it('low confidence pauses that one demo, notifies, and does not use an attempt; fixing the brand resumes it', async () => {
    await tdb.admin`update demo_build_jobs set status = 'done' where status in ('queued','running','waiting_for_reset')`;
    const d = await makeDemo('Low Confidence Remodeling');
    const other = await makeDemo('Waiting Behind Builders');
    const claim = (await worker('claim', { worker: 't3' }, T0)).body as { job: { id: string } };
    const res = await worker(
      'brand-check',
      {
        jobId: claim.job.id,
        confidence: 'low',
        reason: 'The logo on the site is a different brand.'
      },
      T0
    );
    expect(res.body).toMatchObject({ ok: true, proceed: false });
    const [row] =
      await tdb.admin`select status, brand_confidence, brand_reason from demo_clients where id = ${d.id}`;
    expect(row).toMatchObject({ status: 'needs_brand_review', brand_confidence: 'low' });
    const [n] =
      await tdb.admin`select title, body from demo_notifications where demo_id = ${d.id} and kind = 'needs_brand_review'`;
    expect(n.body).toContain('different brand');
    expect(
      (await tdb.admin`select attempts from demo_build_jobs where demo_id = ${d.id}`)[0].attempts
    ).toBe(0);
    // only that demo is paused: the next job still goes
    const next = (await worker('claim', { worker: 't3' }, T0)).body as {
      claimed: boolean;
      demo: { id: string };
    };
    expect(next.demo.id).toBe(other.id);
    await tdb.admin`update demo_build_jobs set status = 'done' where demo_id = ${other.id}`;
    // the paused demo stays paused until the brand is fixed
    expect(
      ((await worker('claim', { worker: 't3' }, days(1))).body as { claimed: boolean }).claimed
    ).toBe(false);
    await staff((tx) =>
      store.overrideBrand(tx, d.id, {
        primary: '#112233',
        logoDataUri: 'data:image/png;base64,iVBORw0KGgo='
      })
    );
    expect((await tdb.admin`select status from demo_clients where id = ${d.id}`)[0].status).toBe(
      'queued'
    );
    const again = (await worker('claim', { worker: 't3' }, days(1))).body as {
      claimed: boolean;
      demo: {
        id: string;
        customValues: { business: { colors: { primary: string }; logo_data_uri: string } };
      };
    };
    expect(again.demo.id).toBe(d.id);
    expect(again.demo.customValues.business.colors.primary).toBe('#112233');
    expect(again.demo.customValues.business.logo_data_uri).toMatch(/^data:image\/png/);
    await tdb.admin`update demo_build_jobs set status = 'done' where demo_id = ${d.id}`;
  });
  it('medium and not_checked continue to the build', async () => {
    await tdb.admin`update demo_build_jobs set status = 'done' where status in ('queued','running','waiting_for_reset')`;
    for (const conf of ['medium', 'not_checked']) {
      const d = await makeDemo(`Continue ${conf} Builders`);
      const claim = (await worker('claim', { worker: 't3' }, T0)).body as { job: { id: string } };
      expect(
        (await worker('brand-check', { jobId: claim.job.id, confidence: conf, reason: 'x' }, T0))
          .body
      ).toMatchObject({ proceed: true });
      expect((await tdb.admin`select status from demo_clients where id = ${d.id}`)[0].status).toBe(
        'building'
      );
      await tdb.admin`update demo_build_jobs set status = 'done' where demo_id = ${d.id}`;
    }
  });
});

describe('share link', () => {
  it('shows only that demo, records views, ends at 30 days, and can be revoked, restored and extended', async () => {
    await clearQueue();
    const d = await makeDemo('Share Link Remodeling');
    const row = await runThrough('Share Link Remodeling');
    const parts = parseShareKey(shareKey(row.slug, row.share_token))!;
    const ok = await system((tx) => store.lookupShare(tx, parts.slug, parts.token, days(1)));
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') expect(ok.values.business.name).toBe('Share Link Remodeling');
    // wrong token and unknown slug look the same
    expect(
      (await system((tx) => store.lookupShare(tx, parts.slug, 'f'.repeat(32), days(1)))).kind
    ).toBe('not_found');
    expect(
      (await system((tx) => store.lookupShare(tx, 'no-such-demo', parts.token, days(1)))).kind
    ).toBe('not_found');
    // view tracking
    await system((tx) =>
      store.recordView(
        tx,
        d.id,
        'estimate_followup',
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148'
      )
    );
    await system((tx) =>
      store.recordView(tx, d.id, 'estimate_followup', 'Mozilla/5.0 (Windows NT 10.0) Chrome/120')
    );
    const sum = await staff((tx) => store.viewSummary(tx, d.id));
    expect(sum.total).toBe(2);
    expect(sum.byDevice).toEqual({ mobile: 1, desktop: 1 });
    // 30 days: live just before, ended at the end time
    const exp = new Date(row.expires_at);
    expect(Math.round((exp.getTime() - T0.getTime()) / 86_400_000)).toBe(30);
    expect(
      (
        await system((tx) =>
          store.lookupShare(tx, parts.slug, parts.token, new Date(exp.getTime() - 1000))
        )
      ).kind
    ).toBe('ok');
    expect((await system((tx) => store.lookupShare(tx, parts.slug, parts.token, exp))).kind).toBe(
      'ended'
    );
    // revoke and restore
    await staff((tx) => store.revokeDemo(tx, d.id, days(2)));
    expect(
      (await system((tx) => store.lookupShare(tx, parts.slug, parts.token, days(3)))).kind
    ).toBe('ended');
    await staff((tx) => store.unrevokeDemo(tx, d.id));
    expect(
      (await system((tx) => store.lookupShare(tx, parts.slug, parts.token, days(3)))).kind
    ).toBe('ok');
    // the expiry sweep marks it expired; extending brings it back
    expect(await staff((tx) => store.expireDue(tx, days(31)))).toBeGreaterThanOrEqual(1);
    expect((await tdb.admin`select status from demo_clients where id = ${d.id}`)[0].status).toBe(
      'expired'
    );
    expect(
      (await system((tx) => store.lookupShare(tx, parts.slug, parts.token, days(32)))).kind
    ).toBe('ended');
    await staff((tx) => store.setExpiry(tx, d.id, new Date(Date.now() + 10 * 86_400_000)));
    expect((await tdb.admin`select status from demo_clients where id = ${d.id}`)[0].status).toBe(
      'ready'
    );
  });
  it('a demo that is not built yet has no public page', async () => {
    const d = await makeDemo('Not Built Yet Builders');
    expect((await system((tx) => store.lookupShare(tx, d.slug, d.shareToken, T0))).kind).toBe(
      'not_found'
    );
  });
  it('builds in place with the deterministic path and notifies', async () => {
    const d = await makeDemo('Build Now Builders');
    const done = await staff((tx) => store.buildNow(tx, d.id));
    expect(done.status).toBe('ready');
    expect(
      (
        await tdb.admin`select count(*)::int as n from demo_build_jobs where demo_id = ${d.id} and status in ('queued','running')`
      )[0].n
    ).toBe(0);
  });
});

describe('scan import into the queue', () => {
  it('queues a batch of the sample scan: skips Weak-only, FL and OK, and keeps rank and batch on each demo', async () => {
    const cards = cardsFromScanJson(
      JSON.parse(readFileSync('tests/fixtures/demo-generator/scan-sample.json', 'utf8'))
    );
    const plan = planBatch(cards, 1);
    const made = [];
    for (const c of plan.toQueue)
      made.push(
        await staff((tx) =>
          store.createDemo(tx, { card: c, brand: fallbackBrand(c.name, c.website, 'test') })
        )
      );
    expect(
      made.map((m) => [m.businessName, m.scanRank, m.batchNumber, m.mainProblem, m.status])
    ).toEqual([
      ['Alpha Remodeling', 1, 1, 'P8', 'queued'],
      ['Bravo Kitchens', 2, 1, 'P3', 'queued'],
      ['Echo Renovations', 5, 1, 'P1', 'queued']
    ]);
    expect(made[0].systems).toEqual(['room_preview']);
    expect(made[0].secondProblem).toBe('P1');
    expect(made[0].problemCard).toMatchObject({
      mainStrength: 'Strong',
      facts: { pagespeedMobile: 41 }
    });
    expect(made[0].buildBrief).toContain('Module: room_preview');
    // a second import with the same name gets its own slug, never another demo's link
    const again = await staff((tx) => store.createDemo(tx, { card: plan.toQueue[0], brand }));
    expect(again.slug).not.toBe(made[0].slug);
    expect(again.shareToken).not.toBe(made[0].shareToken);
  });
});
