import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { clearHostCache, resolveHost } from '@/server/hosts';
import { GET as ask } from '@/app/api/internal/hosts/allow/route';
import { proxy } from '@/proxy';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-7-05 host-based routing in proxy.ts: A1, A2, A11, A12, A13, A14.
let tdb: TestDatabase;
let db: Db;
const SECRET = 'test-host-ask-secret-routing-0123';
const A = 'book.shop-a.com';
const A2 = 'www.shop-a.com';
const B = 'book.shop-b.com';

const setFlag = (on: boolean) => {
  process.env.CUSTOM_DOMAINS_ENABLED = on ? 'true' : 'false';
  resetEnvCacheForTests();
  clearHostCache();
};
const visit = (host: string, path: string, init: { method?: string; origin?: string } = {}) =>
  proxy(
    new NextRequest(`https://${host}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        host,
        cookie: 'better-auth.session_token=stolen; tenant_id=x',
        ...(init.origin ? { origin: init.origin } : {})
      }
    })
  );
const rewrittenTo = (res: Response) => {
  const r = res.headers.get('x-middleware-rewrite');
  return r ? new URL(r).pathname : null;
};
const passedThrough = (res: Response) => res.headers.get('x-middleware-next') === '1';
const insertHost = (
  tenantId: string,
  hostname: string,
  status: string,
  extra: { canonical?: boolean; redirect?: boolean } = {}
) =>
  tdb.admin`insert into tenant_hosts (tenant_id, hostname, status, is_canonical, redirect_to_canonical)
    values (${tenantId}, ${hostname}, ${status}, ${extra.canonical ?? false}, ${extra.redirect ?? false})`;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  await tdb.admin`delete from tenant_hosts`;
  await insertHost(IDS.tenantA, A, 'active', { canonical: true });
  await insertHost(IDS.tenantA, A2, 'active', { redirect: true });
  await insertHost(IDS.tenantB, B, 'active');
  await insertHost(IDS.tenantB, 'pending.shop-b.com', 'pending_dns');
  await insertHost(IDS.tenantB, 'gone.shop-b.com', 'removed');
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'https://portal.kyneticai.com',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real',
    HOST_ASK_SECRET: SECRET,
    BOOKING_PUBLIC_ENABLED: 'true'
  });
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  setFlag(true);
}, 120_000);
afterAll(async () => {
  setFlag(false);
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});
beforeEach(() => setFlag(true));

describe('custom-host routing (SPEC-7-05)', () => {
  it("SPEC-7-05-A1 a verified hostname serves only its own tenant's public page", async () => {
    expect(rewrittenTo(await visit(A, '/'))).toBe('/book/tenant-a');
    expect(rewrittenTo(await visit(B, '/'))).toBe('/book/tenant-b');
    expect(passedThrough(await visit(A, '/book/tenant-a'))).toBe(true);
    expect(passedThrough(await visit(B, '/book/tenant-b/estimate'))).toBe(true);
    // The other tenant's page on this tenant's host is not there at all.
    expect((await visit(A, '/book/tenant-b')).status).toBe(404);
    expect((await visit(B, '/book/tenant-a')).status).toBe(404);
    expect((await visit(A, '/f/tenant-b/contact')).status).toBe(404);
    // The booking API answers only for this host's tenant.
    expect(passedThrough(await visit(A, '/api/public/booking/slots?t=tenant-a'))).toBe(true);
    expect((await visit(A, '/api/public/booking/slots?t=tenant-b')).status).toBe(404);
  });

  it('SPEC-7-05-A2 unknown, pending_dns and removed hosts each return the same bare 404', async () => {
    const answers = await Promise.all(
      ['nobody.example.net', 'pending.shop-b.com', 'gone.shop-b.com'].map(async (h) => {
        const res = await visit(h, '/');
        return { status: res.status, body: await res.text(), rewrite: rewrittenTo(res) };
      })
    );
    for (const a of answers) expect(a).toEqual({ status: 404, body: 'Not found', rewrite: null });
  });

  it('SPEC-7-05-A11 admin, dashboard, api and sign-in paths are 404 with no Set-Cookie', async () => {
    for (const path of [
      '/admin',
      '/admin/platform',
      '/dashboard',
      '/dashboard/settings',
      '/api/auth/session',
      '/api/v1/contacts',
      '/api/internal/hosts/allow',
      '/sign-in',
      '/r/some-token'
    ]) {
      const res = await visit(A, path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get('set-cookie'), path).toBeNull();
    }
    const served = await visit(A, '/');
    expect(served.headers.get('set-cookie')).toBeNull();
    // The served request reaches the page with no cookie at all.
    expect(served.headers.get('x-middleware-request-cookie')).toBeNull();
  });

  it("SPEC-7-05-A12 a POST from the host's own origin is accepted, from another origin refused", async () => {
    const own = await visit(A, '/f/tenant-a/contact', { method: 'POST', origin: `https://${A}` });
    expect(own.status).toBe(200);
    expect(passedThrough(own)).toBe(true);
    for (const origin of ['https://portal.kyneticai.com', `https://${B}`, 'https://evil.example']) {
      const res = await visit(A, '/f/tenant-a/contact', { method: 'POST', origin });
      expect(res.status, origin).toBe(403);
    }
  });

  it('SPEC-7-05-A13 redirect_to_canonical answers 308 to the canonical host, same path', async () => {
    const res = await visit(A2, '/book/tenant-a/estimate?ref=card');
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe(`https://${A}/book/tenant-a/estimate?ref=card`);
    // the canonical host itself is served, never redirected
    expect(passedThrough(await visit(A, '/book/tenant-a/estimate'))).toBe(true);
  });

  it('SPEC-7-05-A14 CUSTOM_DOMAINS_ENABLED=false: ask answers 404 and routing treats the host as unknown', async () => {
    setFlag(false);
    const u = new URL('http://app:3000/api/internal/hosts/allow');
    u.searchParams.set('domain', A);
    u.searchParams.set('secret', SECRET);
    expect((await ask(new Request(u))).status).toBe(404);
    expect(await resolveHost(A, { db })).toBeNull();
    // No custom-host rewrite happens: the request is handled as an ordinary portal request.
    const res = await visit(A, '/');
    expect(rewrittenTo(res)).toBeNull();
    expect(res.status).not.toBe(308);
    setFlag(true);
    expect((await ask(new Request(u))).status).toBe(200);
  });
});
