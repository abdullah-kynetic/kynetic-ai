import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import { GET as ask } from '@/app/api/internal/hosts/allow/route';
import {
  addHost,
  clearHostCache,
  HOST_LIMIT,
  probeHost,
  recheckHost,
  removeHost,
  resolveHost,
  StubDnsResolver,
  StubTlsProbe,
  verifyHost
} from '@/server/hosts';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-7-05 ask endpoint (A3 to A5), data model (A6), DNS verification and jobs (A8 to A10), limits (A15).
let tdb: TestDatabase;
let db: Db;
let worker: Db;
const SECRET = 'test-host-ask-secret-verify-01234';
const TARGET = 'hosts.kyneticai.com';
const staffA = () => ({ ...ctx.ownerA(), role: 'admin' as const });
const staffB = () => ({ ...ctx.ownerB(), role: 'admin' as const });
const dns = new StubDnsResolver();
const tls = new StubTlsProbe();
const probes: string[] = [];
const enqueueProbe = async (_tx: unknown, ref: { hostId: string }) => {
  probes.push(ref.hostId);
};

const setFlag = (on: boolean) => {
  process.env.CUSTOM_DOMAINS_ENABLED = on ? 'true' : 'false';
  resetEnvCacheForTests();
  clearHostCache();
};
const askFor = (domain: string, opts: { secret?: string | null; from?: string } = {}) => {
  const u = new URL('http://app:3000/api/internal/hosts/allow');
  u.searchParams.set('domain', domain);
  const secret = opts.secret === undefined ? SECRET : opts.secret;
  if (secret !== null) u.searchParams.set('secret', secret);
  return ask(new Request(u, { headers: opts.from ? { 'x-forwarded-for': opts.from } : {} }));
};
const statusOf = async (hostname: string) =>
  (
    await tdb.admin`select status from tenant_hosts where hostname = ${hostname} and status <> 'removed'`
  )[0]?.status as string | undefined;
const rowOf = async (hostname: string) =>
  (
    await tdb.admin`select id, tenant_id, verify_token from tenant_hosts
    where hostname = ${hostname} and status <> 'removed'`
  )[0] as {
    id: string;
    tenant_id: string;
    verify_token: string;
  };
const pointRight = (hostname: string, token: string) =>
  dns.set(`_kynetic-verify.${hostname}`, { txt: [token] }).set(hostname, { cname: [TARGET] });
const setStatus = (hostname: string, status: string) =>
  tdb.admin`update tenant_hosts set status = ${status} where hostname = ${hostname} and status <> 'removed'`;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  await tdb.admin`delete from tenant_hosts`;
  db = createDb(tdb.app);
  worker = createDb(tdb.worker);
  Object.assign(process.env, {
    APP_BASE_URL: 'https://portal.kyneticai.com',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real',
    HOST_ASK_SECRET: SECRET,
    CUSTOM_DOMAIN_TARGET: TARGET
  });
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  setFlag(true);
}, 120_000);
afterAll(async () => {
  setFlag(false);
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});
beforeEach(() => {
  clearHostCache();
  probes.length = 0;
});

describe('ask endpoint (SPEC-7-05)', () => {
  it('SPEC-7-05-A3 answers 200 only for dns_verified, cert_pending and active', async () => {
    const h = 'ask.shop-a.com';
    await addHost(staffA(), h, { db });
    const expected: Record<string, number> = {
      pending_dns: 404,
      dns_verified: 200,
      cert_pending: 200,
      active: 200,
      cert_failed: 404,
      dns_lost: 404
    };
    for (const [status, code] of Object.entries(expected)) {
      await setStatus(h, status);
      expect((await askFor(h)).status, status).toBe(code);
    }
    for (const other of ['portal.kyneticai.com', '127.0.0.1', '[::1]', 'nobody.example.net'])
      expect((await askFor(other)).status, other).toBe(404);
    const { id } = await rowOf(h);
    await removeHost(staffA(), id, { db });
    expect((await askFor(h)).status).toBe(404);
  });

  it('SPEC-7-05-A4 no secret is 401; the secret from outside the internal network is 401', async () => {
    expect((await askFor('x.example.net', { secret: null })).status).toBe(401);
    expect(
      (await askFor('x.example.net', { secret: 'wrong-secret-wrong-secret-0000' })).status
    ).toBe(401);
    expect((await askFor('x.example.net', { from: '203.0.113.9' })).status).toBe(401);
    expect((await askFor('x.example.net', { from: '172.18.0.4' })).status).toBe(404);
  });

  it('SPEC-7-05-A5 the 61st ask in a minute from one source is 429', async () => {
    const from = '10.9.9.9';
    for (let i = 0; i < 60; i++) expect((await askFor('y.example.net', { from })).status).toBe(404);
    const over = await askFor('y.example.net', { from });
    expect(over.status).toBe(429);
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0);
    // another source has its own budget
    expect((await askFor('y.example.net', { from: '10.9.9.10' })).status).toBe(404);
  });
});

describe('host data model (SPEC-7-05)', () => {
  it('SPEC-7-05-A6 the database refuses a second live row for a name; after removed it can be added again', async () => {
    const h = 'model.shop-a.com';
    await addHost(staffA(), h, { db });
    await expect(
      tdb.admin`insert into tenant_hosts (tenant_id, hostname) values (${IDS.tenantB}, ${h})`
    ).rejects.toMatchObject({ code: '23505' });
    await expect(addHost(staffB(), h, { db })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'in_use'
    });
    await removeHost(staffA(), (await rowOf(h)).id, { db });
    const again = await addHost(staffB(), h, { db });
    expect(again.tenantId).toBe(IDS.tenantB);
    await removeHost(staffB(), again.id, { db });
  });
});

describe('DNS verification and jobs (SPEC-7-05)', () => {
  // each case starts with tenant A under its host limit
  beforeEach(async () => {
    await tdb.admin`update tenant_hosts set status = 'removed', removed_at = now()
      where tenant_id = ${IDS.tenantA} and status <> 'removed'`;
  });

  it('SPEC-7-05-A8 matching TXT plus the right CNAME verifies; a wrong TXT or a private address does not', async () => {
    const good = 'good.shop-a.com';
    const wrongTxt = 'wrongtxt.shop-a.com';
    const priv = 'private.shop-a.com';
    for (const h of [good, wrongTxt, priv]) await addHost(staffA(), h, { db });

    const g = await rowOf(good);
    pointRight(good, g.verify_token);
    expect(
      await verifyHost(
        { tenantId: IDS.tenantA, hostId: g.id },
        { db: worker, dns, tls, enqueueProbe }
      )
    ).toBe('verified');
    expect(await statusOf(good)).toBe('dns_verified');
    expect(probes).toEqual([g.id]);

    const w = await rowOf(wrongTxt);
    pointRight(wrongTxt, 'not-the-token');
    expect(
      await verifyHost(
        { tenantId: IDS.tenantA, hostId: w.id },
        { db: worker, dns, tls, enqueueProbe }
      )
    ).toBe('still_waiting');
    expect(await statusOf(wrongTxt)).toBe('pending_dns');
    expect(
      (await tdb.admin`select last_error_code from tenant_hosts where id = ${w.id}`)[0]
        .last_error_code
    ).toBe('TXT_MISMATCH');

    const p = await rowOf(priv);
    dns.set(`_kynetic-verify.${priv}`, { txt: [p.verify_token] }).set(priv, { a: ['10.0.0.5'] });
    expect(
      await verifyHost(
        { tenantId: IDS.tenantA, hostId: p.id },
        { db: worker, dns, tls, enqueueProbe }
      )
    ).toBe('still_waiting');
    expect(await statusOf(priv)).toBe('pending_dns');
    expect(
      (await tdb.admin`select last_error_code from tenant_hosts where id = ${p.id}`)[0]
        .last_error_code
    ).toBe('PRIVATE_ADDRESS');
    // Check now from the screen runs the same check
    const r = await recheckHost(ctx.ownerA(), p.id, { db, dns, tls, enqueueProbe });
    expect(r.outcome).toBe('still_waiting');
    // then the probe takes a good certificate to active
    tls.certs.set(good, { subjectNames: [good], validTo: new Date(Date.now() + 30 * 86_400_000) });
    expect(
      await probeHost({ tenantId: IDS.tenantA, hostId: g.id }, 1, { db: worker, dns, tls })
    ).toBe('active');
    expect(await statusOf(good)).toBe('active');
    expect(await resolveHost(good, { db })).toMatchObject({ tenantId: IDS.tenantA });
  });

  it('SPEC-7-05-A9 the verify job twice gives one host.dns_verified event and one notice', async () => {
    const h = 'twice.shop-a.com';
    await addHost(staffA(), h, { db });
    const row = await rowOf(h);
    pointRight(h, row.verify_token);
    const ref = { tenantId: IDS.tenantA, hostId: row.id };
    const noticeCounts = async () => {
      const rows = await tdb.admin`select user_id, count(*)::int as n from notifications
        where tenant_id = ${IDS.tenantA} and link = '/dashboard/settings/domains'
        and title = 'Your domain is verified' group by user_id`;
      return new Map(rows.map((r) => [r.user_id as string, r.n as number]));
    };
    const before = await noticeCounts();
    expect(await verifyHost(ref, { db: worker, dns, tls, enqueueProbe })).toBe('verified');
    expect(await verifyHost(ref, { db: worker, dns, tls, enqueueProbe })).toBe('skipped');
    const events = await tdb.admin`select 1 from pgboss.job where name = 'event.dispatch'
      and data->>'name' = 'host.dns_verified' and data->'payload'->>'hostId' = ${row.id}`;
    expect(events).toHaveLength(1);
    const after = await noticeCounts();
    expect(after.size).toBeGreaterThan(0);
    for (const [user, n] of after) expect(n - (before.get(user) ?? 0), user).toBe(1);
    expect(probes).toEqual([row.id]);
  });

  it('SPEC-7-05-A10 removing a host stops the ask and the page at once; running jobs no-op', async () => {
    const h = 'remove.shop-a.com';
    await addHost(staffA(), h, { db });
    const row = await rowOf(h);
    await setStatus(h, 'active');
    expect((await askFor(h)).status).toBe(200);
    expect(await resolveHost(h, { db })).not.toBeNull(); // warms the cache
    await removeHost(staffA(), row.id, { db });
    expect((await askFor(h)).status).toBe(404);
    expect(await resolveHost(h, { db })).toBeNull();
    const ref = { tenantId: IDS.tenantA, hostId: row.id };
    pointRight(h, row.verify_token);
    expect(await verifyHost(ref, { db: worker, dns, tls, enqueueProbe })).toBe('skipped');
    expect(await probeHost(ref, 1, { db: worker, dns, tls })).toBe('skipped');
    expect((await tdb.admin`select status from tenant_hosts where id = ${row.id}`)[0].status).toBe(
      'removed'
    );
  });

  it('SPEC-7-05-A15 a 4th live host for a tenant is refused', async () => {
    const live = await tdb.admin`select count(*)::int as n from tenant_hosts
      where tenant_id = ${IDS.tenantB} and status <> 'removed'`;
    const start = live[0].n as number;
    for (let i = start; i < HOST_LIMIT; i++)
      await addHost(staffB(), `limit${i}.shop-b.com`, { db });
    await expect(addHost(staffB(), 'one-more.shop-b.com', { db })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'limit'
    });
    // the same name again is not a new host, so it does not count against the limit
    const again = await addHost(staffB(), `limit${HOST_LIMIT - 1}.shop-b.com`, { db });
    expect(again.hostname).toBe(`limit${HOST_LIMIT - 1}.shop-b.com`);
  });
});
