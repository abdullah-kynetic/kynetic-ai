import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ProviderError } from '@/server/adapters/errors';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import {
  FakeReviewFeedProvider,
  pullReviews,
  resolveReviewFeedProvider,
  reviewSummary,
  runReviewsPullSweep,
  saveGbpConnection
} from '@/server/reviews';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-2-08 Part B: Google reviews are read into review_items. The provider is an in-memory fake;
// nothing leaves the process. Synthetic data only.
let tdb: TestDatabase;
let appDb: Db;
let workerDb: Db;
const NOW = new Date('2030-05-10T15:00:00Z');
const TOKEN = 'ya29.synthetic-gbp-token-never-real';
const LOCATION = 'locations/synthetic-0001';

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  await tdb.admin`update tenants set timezone = 'UTC', status = 'active'`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'opm', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  appDb = createDb(tdb.app);
  workerDb = createDb(tdb.worker);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
}, 120_000);
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});
beforeEach(async () => {
  await tdb.admin`delete from review_items`;
  await tdb.admin`delete from review_profiles`;
  await tdb.admin`delete from review_snapshots where source = 'Google' and captured_on > date '2029-01-01'`;
  await tdb.admin`delete from notifications where link = '/dashboard/reviews'`;
  await tdb.admin`delete from tenant_secrets where provider = 'gbp'`;
});

const connect = (tenantId: string = IDS.tenantA) =>
  saveGbpConnection(tenantId, { locationId: LOCATION, token: TOKEN }, { db: workerDb });
const fake = () => {
  const f = new FakeReviewFeedProvider();
  f.expectedToken = TOKEN;
  return f;
};
const count = async (tenantId: string = IDS.tenantA) =>
  (await tdb.admin`select count(*)::int n from review_items where tenant_id = ${tenantId}`)[0]!
    .n as number;

describe('SPEC-2-08 Google review feed', () => {
  it('SPEC-2-08-A4 a pull inserts each review once, a second pull adds none, and a snapshot is written', async () => {
    await connect();
    const g = fake();
    for (let i = 1; i <= 5; i++)
      g.add(LOCATION, {
        externalId: `rev-${i}`,
        rating: i,
        reviewerDisplayName: `Reviewer ${i}`,
        comment: i === 3 ? 'x'.repeat(5000) : `Comment ${i}`,
        publishedAt: new Date(`2030-05-0${i}T12:00:00Z`)
      });

    const first = await pullReviews(IDS.tenantA, { provider: g, db: workerDb, now: NOW });
    expect(first).toEqual({ status: 'synced', added: 5, total: 5 });
    // Three pages of two: every page was read.
    expect(g.calls.map((c) => c.pageToken)).toEqual([null, '2', '4']);
    expect(g.calls.every((c) => c.tokenMatched)).toBe(true);
    expect(await count()).toBe(5);
    const [long] =
      await tdb.admin`select length(comment)::int n from review_items where external_id = 'rev-3'`;
    expect(long!.n).toBe(4000);

    const second = await pullReviews(IDS.tenantA, { provider: g, db: workerDb, now: NOW });
    expect(second).toEqual({ status: 'synced', added: 0, total: 5 });
    expect(await count()).toBe(5);

    const snaps =
      await tdb.admin`select captured_on::text d, review_count, average_rating::float8 avg
      from review_snapshots where tenant_id = ${IDS.tenantA} and source = 'Google' and captured_on = date '2030-05-10'`;
    expect(snaps).toHaveLength(1);
    expect(snaps[0]).toMatchObject({ review_count: 5, avg: 3 });

    const [profile] =
      await tdb.admin`select last_synced_at, last_error, connection_status from review_profiles where tenant_id = ${IDS.tenantA}`;
    expect(profile!.connection_status).toBe('connected');
    expect(profile!.last_error).toBeNull();
    expect(new Date(profile!.last_synced_at).toISOString()).toBe(NOW.toISOString());

    // The other tenant is never touched.
    expect(await count(IDS.tenantB)).toBe(0);
    // The token is stored encrypted, never in plain text.
    const secrets = await tdb.admin`select * from tenant_secrets where provider = 'gbp'`;
    expect(JSON.stringify(secrets)).not.toContain(TOKEN);
  });

  it('SPEC-2-08-A5 a revoked sign-in sets needs_reauth and tells staff once; stub mode calls nothing', async () => {
    await connect();
    const g = fake();
    g.add(LOCATION, { externalId: 'rev-a', rating: 5 });
    g.failWith = new ProviderError('permanent', 'unauthorized', 'Request had invalid credentials');

    expect(await pullReviews(IDS.tenantA, { provider: g, db: workerDb, now: NOW })).toEqual({
      status: 'needs_reauth'
    });
    const [profile] =
      await tdb.admin`select connection_status, last_error from review_profiles where tenant_id = ${IDS.tenantA}`;
    expect(profile).toMatchObject({
      connection_status: 'needs_reauth',
      last_error: 'permanent:unauthorized'
    });
    const notices = () =>
      tdb.admin`select title from notifications where tenant_id = ${IDS.tenantA} and link = '/dashboard/reviews' and kind = 'action_needed'`;
    expect(await notices()).toHaveLength(1);

    // Later sweeps skip the connection: no further call, no second notice.
    const callsBefore = g.calls.length;
    expect(await pullReviews(IDS.tenantA, { provider: g, db: workerDb, now: NOW })).toEqual({
      status: 'skipped',
      reason: 'not_connected'
    });
    expect(g.calls.length).toBe(callsBefore);
    expect(await notices()).toHaveLength(1);
    expect(await count()).toBe(0);

    // 403 (API access not granted) is its own state and sends no reconnect notice.
    await tdb.admin`delete from notifications where link = '/dashboard/reviews'`;
    await connect();
    g.failWith = new ProviderError('permanent', 'forbidden', 'denied');
    expect(await pullReviews(IDS.tenantA, { provider: g, db: workerDb, now: NOW })).toEqual({
      status: 'denied'
    });
    expect(await notices()).toHaveLength(0);

    // Stub mode, or the flag off, resolves no provider, so a sweep calls nothing.
    let made = 0;
    const make = () => {
      made += 1;
      return fake();
    };
    expect(
      resolveReviewFeedProvider({ PROVIDER_MODE: 'stub', GBP_FEED_ENABLED: true }, make)
    ).toBeNull();
    expect(
      resolveReviewFeedProvider({ PROVIDER_MODE: 'live', GBP_FEED_ENABLED: false }, make)
    ).toBeNull();
    expect(made).toBe(0);
    await connect();
    const swept = await runReviewsPullSweep({
      provider: resolveReviewFeedProvider({ PROVIDER_MODE: 'stub', GBP_FEED_ENABLED: true }, make),
      db: workerDb,
      tenantIds: [IDS.tenantA]
    });
    expect(swept).toEqual({ pulled: 0, failed: 0 });
    expect(made).toBe(0);
    expect(await count()).toBe(0);
  });

  it('SPEC-2-08-A6 the Reviews page lists low and high ratings alike, with no filter parameter', async () => {
    await connect();
    const g = fake();
    g.add(LOCATION, {
      externalId: 'low',
      rating: 1,
      comment: 'Late and messy',
      publishedAt: new Date('2030-05-03T10:00:00Z')
    });
    g.add(LOCATION, {
      externalId: 'high',
      rating: 5,
      comment: 'Great job',
      publishedAt: new Date('2030-05-02T10:00:00Z')
    });
    g.add(LOCATION, {
      externalId: 'mid',
      rating: 3,
      publishedAt: new Date('2030-05-01T10:00:00Z')
    });
    await pullReviews(IDS.tenantA, { provider: g, db: workerDb, now: NOW });

    const data = await reviewSummary(ctx.ownerA(), { db: appDb, now: NOW });
    // Every review, newest first, as received: the 1-star review is not hidden or moved down.
    expect(data.reviews.map((r) => [r.rating, r.comment])).toEqual([
      [1, 'Late and messy'],
      [5, 'Great job'],
      [3, null]
    ]);

    // The page reads no rating filter or sort from the address, and the data call takes none.
    const page = readFileSync(join(process.cwd(), 'src/app/dashboard/reviews/page.tsx'), 'utf8');
    const params = page.match(/type SearchParams = \{([^}]*)\}/)?.[1] ?? '';
    expect(params.trim().replace(/;$/, '')).toBe('range?: string');
    expect(page).not.toMatch(/[?&](rating|minRating|stars|sort)=|minRating/);
    const feed = readFileSync(join(process.cwd(), 'src/server/reviews/feed.ts'), 'utf8');
    const lister = feed.slice(feed.indexOf('export async function listReviewItems'));
    expect(lister.slice(0, lister.indexOf('\n}\n'))).not.toMatch(/where|rating\s*[<>=]/i);
  });
});
