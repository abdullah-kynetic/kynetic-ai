import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import {
  completeConnection,
  composioUserIdFor,
  getToolProvider,
  listConnections,
  runToolsHealth,
  signState,
  StubToolProvider,
  type ToolkitStatus,
  type ToolProvider
} from '@/server/tool-connections';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// T4-B2: the hourly tools.health job (SPEC-COMP-A11) and the signed connect callback (SPEC-COMP-A12).
const SECRET = 'callback-test-secret-0123456789abcdefghij';
let tdb: TestDatabase;
let appDb: Db;
let workerDb: Db;
const noEmail = async () => undefined;

/** A provider whose status answer is set per toolkit; anything not listed is active. */
class PerToolkitProvider extends StubToolProvider {
  answers = new Map<string, ToolkitStatus | 'auth' | 'down'>();
  asked: string[] = [];
  override async getStatus(args?: { composioUserId: string; toolkit: string }) {
    this.asked.push(`${args!.composioUserId}/${args!.toolkit}`);
    const a = this.answers.get(args!.toolkit) ?? 'active';
    if (a === 'auth' || a === 'down') {
      this.fail = a;
      try {
        return await super.getStatus();
      } finally {
        this.fail = null;
      }
    }
    return a;
  }
}

async function setConnections(tenantId: string, rows: [string, string][]) {
  await tdb.admin`delete from client_tool_connections where tenant_id = ${tenantId}`;
  for (const [toolkit, status] of rows) {
    await tdb.admin`insert into client_tool_connections (tenant_id, composio_user_id, toolkit, status)
      values (${tenantId}, ${'kyn_' + tenantId}, ${toolkit}, ${status})`;
  }
}

async function statusOf(tenantId: string, toolkit: string) {
  const [r] = await tdb.admin`select status, last_error from client_tool_connections
    where tenant_id = ${tenantId} and toolkit = ${toolkit}`;
  return r as { status: string; last_error: string | null } | undefined;
}

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  appDb = createDb(tdb.app);
  workerDb = createDb(tdb.worker);
  await tdb.admin`delete from client_allowed_tools`;
  await tdb.admin`delete from client_tool_connections`;
  process.env.APP_BASE_URL = 'http://localhost:3000';
  process.env.DATABASE_URL = tdb.urls.app;
  process.env.DATABASE_URL_WORKER = tdb.urls.worker;
  process.env.DATABASE_URL_AUTH = tdb.authUrl;
  process.env.BETTER_AUTH_SECRET = 'x'.repeat(32);
  process.env.APP_ENCRYPTION_KEY = 'y'.repeat(32);
  process.env.PROVIDER_MODE = 'stub';
  process.env.OUTBOUND_ENABLED = 'false';
  resetEnvCacheForTests();
});
afterAll(async () => {
  delete process.env.COMPOSIO_CALLBACK_ENABLED;
  delete process.env.COMPOSIO_CALLBACK_SECRET;
  resetEnvCacheForTests();
  await tdb?.drop();
});

describe('tools.health job', () => {
  it('SPEC-COMP-A11 flips an active connection the provider reports broken to needs_reconnect and tells the client', async () => {
    await setConnections(IDS.tenantA, [
      ['calendar', 'active'],
      ['gmail', 'active'],
      ['drive', 'pending']
    ]);
    await setConnections(IDS.tenantB, [['calendar', 'active']]);
    const p = new PerToolkitProvider();
    p.answers.set('gmail', 'needs_reconnect');
    const emails: unknown[] = [];
    const r = await runToolsHealth({
      db: workerDb,
      provider: p,
      enqueueEmail: async (_tx, n) => void emails.push(n)
    });
    expect(r).toEqual({ checked: 3, flipped: 1, unreachable: 0 });
    // Only active connections are asked about, for both tenants, under each tenant's own user id.
    expect(p.asked.toSorted()).toEqual(
      [
        `${composioUserIdFor(IDS.tenantA)}/calendar`,
        `${composioUserIdFor(IDS.tenantA)}/gmail`,
        `${composioUserIdFor(IDS.tenantB)}/calendar`
      ].toSorted()
    );
    expect((await statusOf(IDS.tenantA, 'gmail'))?.status).toBe('needs_reconnect');
    expect((await statusOf(IDS.tenantA, 'gmail'))?.last_error).toBeTruthy();
    expect((await statusOf(IDS.tenantA, 'calendar'))?.status).toBe('active');
    expect((await statusOf(IDS.tenantA, 'drive'))?.status).toBe('pending');
    const notes = await tdb.admin`select tenant_id, kind, link from notifications
      where tenant_id = ${IDS.tenantA} and link = '/dashboard/settings/tools'`;
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: 'action_needed' });
    expect(emails).toHaveLength(1);
    const [a] = await tdb.admin`select count(*)::int n from audit_log
      where action = 'tool.needs_reconnect' and entity_id = 'gmail' and tenant_id = ${IDS.tenantA}`;
    expect(a!.n).toBe(1);
  });

  it('SPEC-COMP-A11 a provider sign-in error also needs reconnect, an outage changes nothing, and a second run does not notify again', async () => {
    await setConnections(IDS.tenantA, [
      ['calendar', 'active'],
      ['sheets', 'active']
    ]);
    await setConnections(IDS.tenantB, []);
    await tdb.admin`delete from notifications where link = '/dashboard/settings/tools'`;
    const p = new PerToolkitProvider();
    p.answers.set('calendar', 'down');
    p.answers.set('sheets', 'auth');
    const r = await runToolsHealth({ db: workerDb, provider: p, enqueueEmail: noEmail });
    expect(r).toEqual({ checked: 2, flipped: 1, unreachable: 1 });
    expect((await statusOf(IDS.tenantA, 'calendar'))?.status).toBe('active');
    expect((await statusOf(IDS.tenantA, 'sheets'))?.status).toBe('needs_reconnect');
    const again = await runToolsHealth({ db: workerDb, provider: p, enqueueEmail: noEmail });
    expect(again).toEqual({ checked: 1, flipped: 0, unreachable: 1 });
    const [n] = await tdb.admin`select count(*)::int n from notifications
      where link = '/dashboard/settings/tools'`;
    expect(n!.n).toBe(1);
  });

  it('SPEC-COMP-A11 only the system role may list tenants with active connections', async () => {
    await expect(tdb.app`select * from tool_health_tenants()`).rejects.toThrow();
    await expect(tdb.worker`select * from tool_health_tenants()`).rejects.toThrow(/system only/);
  });
});

const start = async (status: string) => setConnections(IDS.tenantA, [['calendar', status]]);

describe('connect callback', () => {
  it('SPEC-COMP-A12 a valid signed state marks the connection active only after the provider confirms it', async () => {
    await start('pending');
    const p = new PerToolkitProvider();
    p.answers.set('calendar', 'pending');
    const state = signState({ tenantId: IDS.tenantA, toolkit: 'calendar' }, SECRET);
    expect(await completeConnection(state, { secret: SECRET, provider: p, db: appDb })).toEqual({
      ok: true,
      status: 'pending'
    });
    expect((await statusOf(IDS.tenantA, 'calendar'))?.status).toBe('pending');
    p.answers.set('calendar', 'active');
    expect(await completeConnection(state, { secret: SECRET, provider: p, db: appDb })).toEqual({
      ok: true,
      status: 'active'
    });
    expect((await listConnections(ctx.ownerA(), { db: appDb }))[0]).toMatchObject({
      toolkit: 'calendar',
      status: 'active'
    });
    // Idempotent on (tenant, toolkit): a second callback changes nothing and audits nothing more.
    await completeConnection(state, { secret: SECRET, provider: p, db: appDb });
    const [a] = await tdb.admin`select count(*)::int n from audit_log
      where action = 'tool.connected' and entity_id = 'calendar' and tenant_id = ${IDS.tenantA}`;
    expect(a!.n).toBe(1);
    expect(p.asked.every((x) => x === `${composioUserIdFor(IDS.tenantA)}/calendar`)).toBe(true);
  });

  it('SPEC-COMP-A12 a forged, expired or missing state, or no secret, is refused and changes nothing', async () => {
    await start('pending');
    const p = new PerToolkitProvider();
    const good = signState({ tenantId: IDS.tenantA, toolkit: 'calendar' }, SECRET);
    const forged = signState({ tenantId: IDS.tenantA, toolkit: 'calendar' }, 'z'.repeat(40));
    const old = signState(
      { tenantId: IDS.tenantA, toolkit: 'calendar' },
      SECRET,
      Date.now() - 11 * 60_000
    );
    for (const [state, secret] of [
      [forged, SECRET],
      [old, SECRET],
      ['', SECRET],
      [`${good}x`, SECRET],
      [good, undefined]
    ] as const) {
      expect(await completeConnection(state, { secret, provider: p, db: appDb })).toEqual({
        ok: false,
        reason: 'bad_state'
      });
    }
    expect(p.asked).toEqual([]);
    expect((await statusOf(IDS.tenantA, 'calendar'))?.status).toBe('pending');
  });

  it('SPEC-COMP-A12 a provider outage on callback leaves the connection pending', async () => {
    await start('pending');
    const p = new PerToolkitProvider();
    p.answers.set('calendar', 'down');
    const state = signState({ tenantId: IDS.tenantA, toolkit: 'calendar' }, SECRET);
    expect(await completeConnection(state, { secret: SECRET, provider: p, db: appDb })).toEqual({
      ok: false,
      reason: 'unavailable'
    });
    expect((await statusOf(IDS.tenantA, 'calendar'))?.status).toBe('pending');
  });

  it('SPEC-COMP-A12 a state signed for tenant B cannot touch tenant A', async () => {
    await start('pending');
    await setConnections(IDS.tenantB, []);
    const p: ToolProvider = new PerToolkitProvider();
    const state = signState({ tenantId: IDS.tenantB, toolkit: 'calendar' }, SECRET);
    await completeConnection(state, { secret: SECRET, provider: p, db: appDb });
    expect((await statusOf(IDS.tenantA, 'calendar'))?.status).toBe('pending');
    expect(await statusOf(IDS.tenantB, 'calendar')).toBeUndefined();
  });

  it('SPEC-COMP-A12 the route answers 404 while the flag is off, then redirects the browser back to settings', async () => {
    await start('pending');
    const { GET, POST } = await import('@/app/api/tools/connections/callback/route');
    const state = signState({ tenantId: IDS.tenantA, toolkit: 'calendar' }, SECRET);
    const url = `http://localhost:3000/api/tools/connections/callback?state=${encodeURIComponent(state)}`;
    const req = (method = 'GET') =>
      new Request(url, { method, headers: { 'x-forwarded-for': '203.0.113.7' } });

    process.env.COMPOSIO_CALLBACK_SECRET = SECRET;
    process.env.COMPOSIO_CALLBACK_ENABLED = 'false';
    resetEnvCacheForTests();
    expect((await GET(req())).status).toBe(404);
    expect((await POST(req('POST'))).status).toBe(404);
    expect((await statusOf(IDS.tenantA, 'calendar'))?.status).toBe('pending');

    process.env.COMPOSIO_CALLBACK_ENABLED = 'true';
    resetEnvCacheForTests();
    (getToolProvider() as StubToolProvider).status = 'active';
    const res = await GET(req());
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(
      'http://localhost:3000/dashboard/settings/tools?connect=done'
    );
    expect((await statusOf(IDS.tenantA, 'calendar'))?.status).toBe('active');

    const bad = await GET(
      new Request('http://localhost:3000/api/tools/connections/callback?state=nope', {
        headers: { 'x-forwarded-for': '203.0.113.7' }
      })
    );
    expect(bad.status).toBe(303);
    expect(bad.headers.get('location')).toBe(
      'http://localhost:3000/dashboard/settings/tools?connect=failed'
    );
    const posted = await POST(req('POST'));
    expect(posted.status).toBe(200);
    expect(await posted.json()).toEqual({ ok: true, status: 'active' });
  });
});
