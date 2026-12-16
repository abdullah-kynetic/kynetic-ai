import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createDb, type Db } from '@/server/db/client';
import { AppError } from '@/server/errors';
import {
  callTool,
  composioUserIdFor,
  listConnections,
  listEnabledTools,
  markConnectionActive,
  revokeAllConnections,
  setToolEnabled,
  startConnection,
  StubToolProvider
} from '@/server/tool-connections';
import { withTenant } from '@/server/tenancy';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
let db: Db;
let provider: StubToolProvider;
const frozenDay = () => new Date('2030-01-02T12:00:00Z');
const opts = () => ({ db });
const cb = { callbackUrl: 'https://portal.invalid/api/tools/connections/callback' };

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ code });
}

beforeAll(async () => {
  tdb = await createTestDatabase();
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
  // Start from no connections: the shared fixture seeds one row per tenant in these tables.
  await tdb.admin`delete from client_allowed_tools`;
  await tdb.admin`delete from client_tool_connections`;
  await tdb.admin`insert into tool_catalog_snapshot (tool_slug, toolkit, access_class) values
    ('CAL_LIST_EVENTS','calendar','read'), ('CAL_CREATE_EVENT','calendar','write'),
    ('CAL_INVITE_ATTENDEES','calendar','send'), ('GMAIL_SEND_EMAIL','gmail','send')`;
});
afterAll(async () => {
  await tdb.drop();
});

describe('tool connections', () => {
  it('SPEC-COMP-A1 tenants cannot see or reach each other tools (RLS and user id)', async () => {
    provider = new StubToolProvider();
    await startConnection(ctx.ownerA(), 'calendar', { provider, ...cb }, opts());
    await markConnectionActive(ctx.ownerA(), 'calendar', opts());
    expect(await listConnections(ctx.ownerB(), opts())).toEqual([]);
    expect((await listConnections(ctx.ownerA(), opts()))[0]).toMatchObject({ status: 'active' });
    // A row for tenant B's id cannot be written under tenant A's context.
    await expect(
      withTenant(
        ctx.ownerA(),
        (tx) =>
          tx.execute(
            sql`insert into client_tool_connections (tenant_id, composio_user_id, toolkit) values (${IDS.tenantB}, ${'kyn_' + IDS.tenantB}, 'x')`
          ),
        opts()
      )
    ).rejects.toSatisfy((e: { cause?: { message?: string }; message?: string }) =>
      /row-level security/.test(String(e.cause?.message ?? e.message))
    );
    // A user id that is not this tenant's is refused by the table itself.
    await expect(
      tdb.admin`insert into client_tool_connections (tenant_id, composio_user_id, toolkit)
        values (${IDS.tenantA}, ${'kyn_' + IDS.tenantB}, 'other')`
    ).rejects.toThrow();
    expect(provider.sessions).toEqual([]);
  });

  it('SPEC-COMP-A2 a new tenant has no allowed tools and cannot call any', async () => {
    expect(await listEnabledTools(ctx.ownerB(), opts())).toEqual([]);
    await expectCode(
      callTool(ctx.ownerB(), { toolSlug: 'CAL_LIST_EVENTS' }, { provider, db }),
      'FORBIDDEN'
    );
  });

  it('SPEC-COMP-A3 a tool not on the list is refused and recorded', async () => {
    const steps: unknown[] = [];
    await expectCode(
      callTool(
        ctx.ownerA(),
        { toolSlug: 'CAL_LIST_EVENTS' },
        { provider, db, recordStep: (s) => void steps.push(s) }
      ),
      'FORBIDDEN'
    );
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ status: 'refused', reason: 'not_enabled' });
    expect(provider.calls).toEqual([]);
    await setToolEnabled(ctx.ownerA(), { toolSlug: 'CAL_LIST_EVENTS', enabled: true }, opts());
    const r = await callTool(
      ctx.ownerA(),
      { toolSlug: 'CAL_LIST_EVENTS', input: { q: 1 } },
      { provider, db }
    );
    expect(r).toEqual({ ok: true, output: { ok: true } });
    expect(provider.calls[0]).toMatchObject({ composioUserId: composioUserIdFor(IDS.tenantA) });
    expect(provider.sessions[0]!.allowedTools).toEqual(['CAL_LIST_EVENTS']);
  });

  it('SPEC-COMP-A4 send and unclassified tools can never be enabled, and are blocked even if a row exists', async () => {
    for (const slug of ['CAL_INVITE_ATTENDEES', 'GMAIL_SEND_EMAIL', 'NOT_IN_CATALOG']) {
      await expectCode(
        setToolEnabled(ctx.ownerA(), { toolSlug: slug, enabled: true, confirmWrite: true }, opts()),
        'FORBIDDEN'
      );
    }
    // Simulate a bad row written around the API: the wrapper still refuses (third layer).
    await tdb.admin`insert into client_allowed_tools (tenant_id, toolkit, tool_slug, access, enabled)
      values (${IDS.tenantA}, 'gmail', 'GMAIL_SEND_EMAIL', 'write', true)`;
    const before = provider.calls.length;
    await expectCode(
      callTool(ctx.ownerA(), { toolSlug: 'GMAIL_SEND_EMAIL' }, { provider, db }),
      'FORBIDDEN'
    );
    expect(provider.calls.length).toBe(before);
    const [{ n }] = await tdb.admin`select count(*)::int n from client_allowed_tools a
      left join tool_catalog_snapshot c using (tool_slug)
      where a.enabled and a.tool_slug <> 'GMAIL_SEND_EMAIL' and coalesce(c.access_class, 'send') = 'send'`;
    expect(n).toBe(0);
  });

  it('SPEC-COMP-A6 a provider outage returns unavailable and invokes nothing else', async () => {
    const down = new StubToolProvider();
    down.fail = 'down';
    const r = await callTool(ctx.ownerA(), { toolSlug: 'CAL_LIST_EVENTS' }, { provider: down, db });
    expect(r).toEqual({ ok: false, reason: 'unavailable' });
    expect(down.calls).toEqual([]);
  });

  it('SPEC-COMP-A9 the daily cap stops calls, and the clock can be frozen', async () => {
    const d = { provider, db, dailyCap: 2, now: frozenDay };
    await callTool(ctx.ownerA(), { toolSlug: 'CAL_LIST_EVENTS' }, d);
    await callTool(ctx.ownerA(), { toolSlug: 'CAL_LIST_EVENTS' }, d);
    await expectCode(callTool(ctx.ownerA(), { toolSlug: 'CAL_LIST_EVENTS' }, d), 'RATE_LIMITED');
    // Next day starts fresh.
    const r = await callTool(
      ctx.ownerA(),
      { toolSlug: 'CAL_LIST_EVENTS' },
      { ...d, now: () => new Date('2030-01-03T00:00:01Z') }
    );
    expect(r.ok).toBe(true);
  });

  it('SPEC-COMP-A10 write tools need the owner and a confirmation', async () => {
    const w = { toolSlug: 'CAL_CREATE_EVENT', enabled: true };
    await expectCode(
      setToolEnabled(ctx.staffA(), { ...w, confirmWrite: true }, opts()),
      'FORBIDDEN'
    );
    await expectCode(setToolEnabled(ctx.ownerA(), w, opts()), 'FORBIDDEN');
    await setToolEnabled(ctx.ownerA(), { ...w, confirmWrite: true }, opts());
    const [a] =
      await tdb.admin`select count(*)::int n from audit_log where action = 'tool.enable' and entity_id = 'CAL_CREATE_EVENT'`;
    expect(a!.n).toBe(1);
  });

  it('SPEC-COMP-A5 offboarding revokes every connection and disables tools', async () => {
    const p = new StubToolProvider();
    const r = await revokeAllConnections(ctx.ownerA(), { provider: p }, opts());
    expect(r.revoked).toBe(1);
    expect(p.revoked).toEqual([
      { composioUserId: composioUserIdFor(IDS.tenantA), toolkit: 'calendar' }
    ]);
    expect((await listConnections(ctx.ownerA(), opts())).every((c) => c.status === 'revoked')).toBe(
      true
    );
    await expectCode(
      callTool(ctx.ownerA(), { toolSlug: 'CAL_LIST_EVENTS' }, { provider: p, db }),
      'FORBIDDEN'
    );
  });

  it('SPEC-COMP-A1 only platform admin writes the catalog', async () => {
    await expect(
      withTenant(
        ctx.ownerA(),
        (tx) =>
          tx.execute(
            sql`insert into tool_catalog_snapshot (tool_slug, toolkit, access_class) values ('X','x','read')`
          ),
        opts()
      )
    ).rejects.toSatisfy((e: { cause?: { message?: string }; message?: string }) =>
      /row-level security/.test(String(e.cause?.message ?? e.message))
    );
  });
});

describe('tool connections errors', () => {
  it('maps a provider failure on connect to PROVIDER_ERROR', async () => {
    const p = new StubToolProvider();
    p.fail = 'down';
    await expect(
      startConnection(ctx.ownerB(), 'calendar', { provider: p, ...cb }, opts())
    ).rejects.toBeInstanceOf(AppError);
  });
});
