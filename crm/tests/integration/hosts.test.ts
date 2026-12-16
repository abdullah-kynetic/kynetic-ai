import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import { GET as ask } from '@/app/api/internal/hosts/allow/route';
import {
  addHost,
  clearHostCache,
  hostAllowed,
  markDnsVerified,
  removeHost,
  resolveHost
} from '@/server/hosts';
import { withTenant } from '@/server/tenancy';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-2-10 acceptance: tenant_hosts, resolve_host, host_allowed and the Caddy ask endpoint.
let tdb: TestDatabase;
let db: Db;
const SECRET = 'test-host-ask-secret-0123456789';
const staffA = () => ({ ...ctx.ownerA(), role: 'admin' as const });
const staffB = () => ({ ...ctx.ownerB(), role: 'admin' as const });

const setFlag = (on: boolean) => {
  process.env.CUSTOM_DOMAINS_ENABLED = on ? 'true' : 'false';
  resetEnvCacheForTests();
};
const call = (domain: string | null, secret: string | null = SECRET) => {
  const u = new URL('http://app:3000/api/internal/hosts/allow');
  if (domain !== null) u.searchParams.set('domain', domain);
  if (secret !== null) u.searchParams.set('secret', secret);
  return ask(new Request(u));
};
const setStatus = (host: string, status: string) =>
  tdb.admin`update tenant_hosts set status = ${status} where hostname = ${host} and status <> 'removed'`;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  await tdb.admin`delete from tenant_hosts`;
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real',
    HOST_ASK_SECRET: SECRET
  });
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  setFlag(true);
}, 120_000);
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});
beforeEach(() => clearHostCache());

describe('tenant hosts (SPEC-2-10)', () => {
  it('SPEC-2-10-A2 a hostname maps to one tenant; case, dot and punycode variants collapse', async () => {
    const h = await addHost(staffA(), 'Book.Shop-A.com.', { db });
    expect(h.hostname).toBe('book.shop-a.com');
    await expect(addHost(staffB(), 'BOOK.shop-a.com', { db })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'in_use'
    });
    await expect(addHost(staffA(), 'portal.kyneticai.com', { db })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
    await expect(addHost(ctx.ownerA(), 'x.example.org', { db })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
  });

  it('SPEC-2-10-A6 TXT proof is required to mark DNS verified', async () => {
    const [h] =
      await tdb.admin`select id, verify_token from tenant_hosts where hostname = 'book.shop-a.com'`;
    await expect(markDnsVerified(staffA(), h.id, ['not-the-token'], { db })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
    expect((await tdb.admin`select status from tenant_hosts where id = ${h.id}`)[0].status).toBe(
      'pending_dns'
    );
    const row = await markDnsVerified(staffA(), h.id, [h.verify_token], { db });
    expect(row.status).toBe('dns_verified');
  });

  it('SPEC-2-10-A3 ask says yes only for dns_verified, cert_pending, active', async () => {
    const host = 'book.shop-a.com';
    for (const [status, code] of [
      ['pending_dns', 404],
      ['dns_verified', 200],
      ['cert_pending', 200],
      ['active', 200],
      ['cert_failed', 404],
      ['dns_lost', 404]
    ] as const) {
      await setStatus(host, status);
      expect((await call(host)).status, status).toBe(code);
    }
    expect((await call('unknown.example.net')).status).toBe(404);
    expect((await call('portal.kyneticai.com')).status).toBe(404);
  });

  it('SPEC-2-10-A4 secret, malformed and no reflection', async () => {
    expect((await call('book.shop-a.com', 'wrong')).status).toBe(401);
    expect((await call('book.shop-a.com', null)).status).toBe(401);
    expect((await call(null)).status).toBe(400);
    const r = await call('book.shop-a.com');
    expect(await r.text()).toBe('');
  });

  it('SPEC-2-10-A1/A10 only an active host of a live tenant resolves, to its own tenant', async () => {
    await setStatus('book.shop-a.com', 'active');
    expect(await resolveHost('book.shop-a.com', { db })).toMatchObject({ tenantId: IDS.tenantA });
    expect(await resolveHost('book.shop-b.com', { db })).toBeNull();
    for (const s of ['pending_dns', 'cert_failed', 'dns_lost']) {
      await setStatus('book.shop-a.com', s);
      clearHostCache();
      expect(await resolveHost('book.shop-a.com', { db }), s).toBeNull();
    }
    await setStatus('book.shop-a.com', 'active');
    await tdb.admin`update tenants set status = 'suspended' where id = ${IDS.tenantA}`;
    clearHostCache();
    expect(await resolveHost('book.shop-a.com', { db })).toBeNull();
    expect(await hostAllowed('book.shop-a.com', { db })).toBe(false);
    await tdb.admin`update tenants set status = 'active' where id = ${IDS.tenantA}`;
    clearHostCache();
    expect(await resolveHost('book.shop-a.com', { db })).not.toBeNull();
  });

  it('SPEC-2-10-A5 removing a host answers 404 at once and frees the name', async () => {
    const [h] = await tdb.admin`select id from tenant_hosts where hostname = 'book.shop-a.com'`;
    expect((await call('book.shop-a.com')).status).toBe(200);
    await resolveHost('book.shop-a.com', { db }); // warm the cache
    await removeHost(staffA(), h.id, { db });
    expect((await call('book.shop-a.com')).status).toBe(404);
    expect(await resolveHost('book.shop-a.com', { db })).toBeNull();
    const again = await addHost(staffB(), 'book.shop-a.com', { db }); // name is free again
    expect(again.tenantId).toBe(IDS.tenantB);
  });

  it('SPEC-2-10-A7 the kill switch makes ask answer 404 for a verified host', async () => {
    await setStatus('book.shop-a.com', 'dns_verified');
    expect((await call('book.shop-a.com')).status).toBe(200);
    setFlag(false);
    expect((await call('book.shop-a.com')).status).toBe(404);
    setFlag(true);
  });

  it('SPEC-2-10-I1 tenant A cannot read tenant B hosts', async () => {
    const rows = await withTenant(
      ctx.ownerA(),
      (tx) => tx.execute(`select tenant_id from tenant_hosts` as never),
      { db }
    );
    const owners = (rows as unknown as { tenant_id: string }[]).map((r) => r.tenant_id);
    expect(owners.length).toBeGreaterThan(0);
    expect(owners.every((t) => t === IDS.tenantA)).toBe(true);
  });

  it('SPEC-2-10-I3 resolve_host and host_allowed refuse a tenant-role caller', async () => {
    await setStatus('book.shop-a.com', 'active');
    const rows = await withTenant(
      ctx.ownerB(),
      (tx) => tx.execute(`select * from resolve_host('book.shop-a.com')` as never),
      { db }
    );
    expect((rows as unknown as unknown[]).length).toBe(0);
    const ok = await withTenant(
      ctx.ownerB(),
      (tx) => tx.execute(`select host_allowed('book.shop-a.com') as ok` as never),
      { db }
    );
    expect((ok as unknown as { ok: boolean }[])[0].ok).toBe(false);
  });
});
