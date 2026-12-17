import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { clearSubscribers, deliver, type EventEnvelope } from '@/server/events';
import { N8N_PUSH_SECRET } from '@/server/admin/lead-webhooks';
import { registerN8nEventSubscribers } from '@/server/integrations/n8n';
import { buildKeyring } from '@/server/secrets/crypto';
import { writeTenantSecret } from '@/server/secrets';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';

const keyring = buildKeyring({
  APP_ENCRYPTION_KEY: 'synthetic-test-key-not-real-000000000000',
  APP_ENCRYPTION_KEY_VERSION: 1
});
let tdb: TestDatabase;
let workerDb: Db;

const event = (id: string, over: Partial<EventEnvelope> = {}): EventEnvelope => ({
  id,
  name: 'lead.created',
  version: 1,
  tenantId: IDS.tenantA,
  occurredAt: '2026-12-16T12:00:00.000Z',
  actor: { type: 'system' },
  payload: { contactId: '44444444-4444-4444-8444-444444444444' },
  correlationId: '99999999-9999-4999-8999-999999999999',
  ...over
});
const deliveries = async (eventId: string) =>
  tdb.admin`select status, http_status, skip_reason, run_id from event_hook_deliveries where event_id = ${eventId} order by created_at`;

beforeAll(async () => {
  tdb = await createTestDatabase();
  await seedTwoTenants(tdb.admin);
  workerDb = createDb(tdb.worker);
  await tdb.admin`update tenant_modules set config = ${tdb.admin.json({
    n8nWebhookUrl: 'https://n8n.example.test/hooks/a'
  })} where tenant_id = ${IDS.tenantA} and module_key = 'platform'`;
  await writeTenantSecret(workerDb, { tenantId: IDS.tenantA, ...N8N_PUSH_SECRET }, 'hook-secret', {
    keyring
  });
});
afterAll(async () => {
  clearSubscribers();
  await tdb?.drop();
});

describe('SPEC-4-S1-02 event hook', () => {
  it('SPEC-4-S1-02-A2: a lead.created is delivered once with run and correlation headers and a delivery row', async () => {
    clearSubscribers();
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
    registerN8nEventSubscribers({ db: workerDb, fetcher: fetcher as typeof fetch, keyring });
    const e = event('aaaaaaaa-0000-4000-8000-000000000001');
    await deliver(e, 'n8n-lead-created');
    expect(fetcher).toHaveBeenCalledTimes(1);
    const h = new Headers((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].headers);
    expect(h.get('x-kynetic-correlation-id')).toBe(e.correlationId);
    expect(h.get('x-kynetic-run-id')).toMatch(/^[0-9a-f-]{36}$/);
    expect(h.get('x-kynetic-timestamp')).toBeTruthy();
    const rows = await deliveries(e.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'delivered', http_status: 204 });
    expect(rows[0]!.run_id).toBe(h.get('x-kynetic-run-id'));
  });

  it('SPEC-4-S1-02-A3: an event from the service API is not delivered', async () => {
    clearSubscribers();
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
    registerN8nEventSubscribers({ db: workerDb, fetcher: fetcher as typeof fetch, keyring });
    const e = event('aaaaaaaa-0000-4000-8000-000000000002', {
      payload: { contactId: 'x', origin: 'service-api' }
    });
    await deliver(e, 'n8n-lead-created');
    expect(fetcher).not.toHaveBeenCalled();
    expect(await deliveries(e.id)).toHaveLength(0);
  });

  it('SPEC-4-S1-02-A4: the same event delivered twice reuses one run and logs each attempt', async () => {
    clearSubscribers();
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
    registerN8nEventSubscribers({ db: workerDb, fetcher: fetcher as typeof fetch, keyring });
    const e = event('aaaaaaaa-0000-4000-8000-000000000004');
    await deliver(e, 'n8n-lead-created');
    await deliver(e, 'n8n-lead-created');
    const [r] =
      await tdb.admin`select count(*)::int as n from runs where trigger_ref = 'lead.created'
      and external_ref = ${`${IDS.tenantA}:hook:${e.id}`}`;
    expect(r.n).toBe(1);
    expect(await deliveries(e.id)).toHaveLength(2);
  });

  it('SPEC-4-S1-02-A5: a payload carrying a phone or email is skipped, never pushed', async () => {
    clearSubscribers();
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
    registerN8nEventSubscribers({ db: workerDb, fetcher: fetcher as typeof fetch, keyring });
    const e = event('aaaaaaaa-0000-4000-8000-000000000005', {
      payload: { contactId: 'x', phone: '+15555550100' }
    });
    await deliver(e, 'n8n-lead-created');
    expect(fetcher).not.toHaveBeenCalled();
    expect((await deliveries(e.id))[0]).toMatchObject({
      status: 'skipped',
      skip_reason: 'payload_not_ids_only'
    });
  });

  it('SPEC-4-S1-02-A6: delivery rows of tenant A are invisible to tenant B', async () => {
    const rows = await tdb.worker.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${IDS.tenantB}, true), set_config('app.role', 'system', true)`;
      return tx`select tenant_id from event_hook_deliveries`;
    });
    // The fixture seeds one row per tenant; B sees only its own, never A's delivery rows.
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.tenant_id).toBe(IDS.tenantB);
  });

  it('SPEC-4-S1-02-A7: a suspended tenant gets no delivery and a skipped row', async () => {
    clearSubscribers();
    await tdb.admin`update tenants set status = 'suspended' where id = ${IDS.tenantA}`;
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
    registerN8nEventSubscribers({ db: workerDb, fetcher: fetcher as typeof fetch, keyring });
    const e = event('aaaaaaaa-0000-4000-8000-000000000007');
    await deliver(e, 'n8n-lead-created');
    expect(fetcher).not.toHaveBeenCalled();
    expect((await deliveries(e.id))[0]).toMatchObject({
      status: 'skipped',
      skip_reason: 'tenant_suspended'
    });
    await tdb.admin`update tenants set status = 'active' where id = ${IDS.tenantA}`;
  });
});
