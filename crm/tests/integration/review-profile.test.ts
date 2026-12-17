import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { getReviewLink, getReviewProfile, saveReviewProfile } from '@/server/reviews';
import { withTenant } from '@/server/tenancy';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-2-08 Part A: one validated review link per tenant in review_profiles. Synthetic data only.
let tdb: TestDatabase;
let appDb: Db;
const sys = (tenantId: string) => ({ tenantId, role: 'system' as const });
const linkOf = (tenantId: string) => withTenant(sys(tenantId), getReviewLink, { db: appDb });

// The backfill statement from migration 1151, re-run against rows written after migrate.
const backfill = (() => {
  const file = readFileSync(join(process.cwd(), 'drizzle', '1151_review_profiles.sql'), 'utf8');
  const stmt = file
    .split('--> statement-breakpoint')
    .find((s) => s.includes('INSERT INTO review_profiles'));
  if (!stmt) throw new Error('backfill statement not found in 1151_review_profiles.sql');
  return stmt.trim();
})();

beforeAll(async () => {
  tdb = await createTestDatabase();
  await seedTwoTenants(tdb.admin);
  appDb = createDb(tdb.app);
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
  await tdb?.drop();
});

const setLegacy = (tenantId: string, url: string | null) =>
  tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, config)
    values (${tenantId}, 'opm', true, ${tdb.admin.json(url === null ? {} : { review_url: url })})
    on conflict (tenant_id, module_key) do update set config = excluded.config`;

describe('SPEC-2-08 review link profile', () => {
  it('SPEC-2-08-A2 the backfill copies a valid legacy link and leaves an invalid one', async () => {
    await tdb.admin`delete from review_profiles`;
    await setLegacy(IDS.tenantA, 'https://g.page/r/valid-example/review');
    await setLegacy(IDS.tenantB, 'http://insecure.example.test/review');
    await tdb.admin.unsafe(backfill);
    const rows =
      await tdb.admin`select tenant_id, google_review_url, connection_status from review_profiles order by tenant_id`;
    const a = rows.find((r) => r.tenant_id === IDS.tenantA);
    const b = rows.find((r) => r.tenant_id === IDS.tenantB);
    expect(a).toMatchObject({
      google_review_url: 'https://g.page/r/valid-example/review',
      connection_status: 'link_only'
    });
    expect(b).toBeUndefined();

    // Re-running changes nothing: a saved profile is never overwritten by the legacy key.
    await tdb.admin`update review_profiles set google_review_url = 'https://g.page/r/saved/review' where tenant_id = ${IDS.tenantA}`;
    await tdb.admin.unsafe(backfill);
    const [again] =
      await tdb.admin`select google_review_url from review_profiles where tenant_id = ${IDS.tenantA}`;
    expect(again!.google_review_url).toBe('https://g.page/r/saved/review');
  });

  it('SPEC-2-08-A3 review requests read review_profiles first, then the legacy key', async () => {
    await tdb.admin`delete from review_profiles`;
    await setLegacy(IDS.tenantA, 'https://g.page/r/legacy-example/review');
    // No profile row: the legacy key is used.
    expect(await linkOf(IDS.tenantA)).toBe('https://g.page/r/legacy-example/review');

    // A profile row wins over the legacy key.
    await tdb.admin`insert into review_profiles (tenant_id, google_review_url, connection_status)
      values (${IDS.tenantA}, 'https://g.page/r/profile-example/review', 'link_only')`;
    expect(await linkOf(IDS.tenantA)).toBe('https://g.page/r/profile-example/review');

    // A profile with no link falls back to the legacy key; neither gives none.
    await tdb.admin`update review_profiles set google_review_url = null where tenant_id = ${IDS.tenantA}`;
    expect(await linkOf(IDS.tenantA)).toBe('https://g.page/r/legacy-example/review');
    await setLegacy(IDS.tenantA, null);
    expect(await linkOf(IDS.tenantA)).toBeNull();

    // An unsafe legacy value is never returned as a link.
    await setLegacy(IDS.tenantA, 'javascript:alert(1)');
    expect(await linkOf(IDS.tenantA)).toBeNull();
  });

  it('SPEC-2-08-A3 saving the link again never disconnects a connected Google feed', async () => {
    await tdb.admin`delete from review_profiles`;
    const save = (url: string) =>
      withTenant(sys(IDS.tenantA), (tx) => saveReviewProfile(tx, { googleReviewUrl: url }), {
        db: appDb
      });
    const profile = () => withTenant(sys(IDS.tenantA), getReviewProfile, { db: appDb });
    expect(await profile()).toEqual({ googleReviewUrl: null, connectionStatus: 'none' });
    await save('https://g.page/r/first-example/review');
    expect((await profile()).connectionStatus).toBe('link_only');
    await tdb.admin`update review_profiles set connection_status = 'connected' where tenant_id = ${IDS.tenantA}`;
    await save('https://g.page/r/second-example/review');
    expect(await profile()).toEqual({
      googleReviewUrl: 'https://g.page/r/second-example/review',
      connectionStatus: 'connected'
    });
    expect(await save('http://g.page/r/not-https')).toEqual({
      ok: false,
      error: "That doesn't look like a Google review link."
    });
  });
});
