import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { clearSubscribers, deliver, type EventEnvelope } from '@/server/events';
import { N8N_PUSH_SECRET } from '@/server/admin/lead-webhooks';
import { HOOK_EVENTS, registerN8nEventSubscribers } from '@/server/integrations/n8n';
import {
  HOOK_FAILURE_ALERT_PER_HOUR,
  getHookDeliveryOverview,
  replayHookDelivery
} from '@/server/integrations/n8n-deliveries';
import { stopJobs } from '@/server/jobs';
import { buildKeyring } from '@/server/secrets/crypto';
import { writeTenantSecret } from '@/server/secrets';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';

// T4-A2: SPEC-4-S1-02 sections 6 (event catalog), 10 (owner view, replay) and 11 (failure alert).
const keyring = buildKeyring({
  APP_ENCRYPTION_KEY: 'synthetic-test-key-not-real-000000000000',
  APP_ENCRYPTION_KEY_VERSION: 1
});
const admin = { id: IDS.admin, kyneticRole: 'admin' as const };
const va = { id: IDS.va, kyneticRole: 'va' as const };
const owner = { id: IDS.ownerA, kyneticRole: null };
let tdb: TestDatabase;
let workerDb: Db;
let n = 0;

const event = (name: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: `bbbbbbbb-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  name,
  version: 1,
  tenantId: IDS.tenantA,
  occurredAt: '2026-12-17T12:00:00.000Z',
  actor: { type: 'system' },
  payload,
  correlationId: '99999999-9999-4999-8999-999999999999'
});
const subscriberOf = (name: string) => `n8n-${name.replaceAll('.', '-')}`;
const rowsOf = (eventId: string) =>
  tdb.admin`select id, status, envelope, replayed_at from event_hook_deliveries
    where event_id = ${eventId} order by created_at`;
const register = (status: number) => {
  clearSubscribers();
  const fetcher = vi.fn(async () => new Response(null, { status }));
  registerN8nEventSubscribers({ db: workerDb, fetcher: fetcher as typeof fetch, keyring });
  return fetcher;
};
/** A delivery that n8n answered with a 500: the subscriber throws so pg-boss retries it. */
const failOnce = async (e: EventEnvelope) => {
  register(500);
  await expect(deliver(e, subscriberOf(e.name))).rejects.toThrow(/500/);
  const rows = await rowsOf(e.id);
  return rows[rows.length - 1]!;
};

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32),
    PROVIDER_MODE: 'stub',
    OUTBOUND_ENABLED: 'false'
  });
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
  await stopJobs();
  await tdb?.drop();
});

describe('SPEC-4-S1-02 section 6 catalog emit points (T4-A2)', () => {
  const catalog: [string, Record<string, unknown>][] = [
    ['call.missed', { callId: 'c1', contactId: 'k1', outcome: 'no_answer', startedAt: 'x' }],
    ['appointment.cancelled', { appointmentId: 'a1', resourceId: 'r1', serviceId: 's1' }],
    ['appointment.no_show', { appointmentId: 'a2', resourceId: 'r1', serviceId: 's1' }],
    ['quote.sent', { quoteId: 'q1', contactId: 'k1' }],
    ['approval.decided', { approvalId: 'p1', decision: 'approved' }]
  ];
  it.each(catalog)(
    'SPEC-4-S1-02 catalog: %s is in the hook catalog and reaches the client n8n once',
    async (name, payload) => {
      expect(HOOK_EVENTS).toContain(name);
      const fetcher = register(204);
      const e = event(name, payload);
      await deliver(e, subscriberOf(name));
      expect(fetcher).toHaveBeenCalledTimes(1);
      const h = new Headers((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].headers);
      expect(h.get('x-kynetic-event-name')).toBe(name);
      const rows = await rowsOf(e.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 'delivered', envelope: null });
    }
  );
});

describe('SPEC-4-S1-02 sections 10 and 11 replay and alert (T4-A2)', () => {
  it('SPEC-4-S1-02 section 10: a failed push keeps its ids-only envelope; delivered and skipped rows keep none', async () => {
    const failed = event('quote.sent', { quoteId: 'q2', contactId: 'k2' });
    const row = await failOnce(failed);
    expect(row.status).toBe('failed');
    expect(row.envelope).toMatchObject({
      id: failed.id,
      name: 'quote.sent',
      payload: failed.payload
    });

    register(204);
    const skipped = event('quote.sent', { quoteId: 'q3', email: 'someone@example.test' });
    await deliver(skipped, subscriberOf('quote.sent'));
    expect((await rowsOf(skipped.id))[0]).toMatchObject({ status: 'skipped', envelope: null });
  });

  it('SPEC-4-S1-02 section 10: replay re-enqueues the same event for the same subscriber once, with an audit row', async () => {
    const e = event('approval.decided', { approvalId: 'p2', decision: 'rejected' });
    const row = await failOnce(e);
    const overview = await getHookDeliveryOverview(admin, IDS.tenantA, { db: workerDb });
    expect(overview.deliveries.find((d) => d.id === row.id)?.canReplay).toBe(true);

    const result = await replayHookDelivery(admin, IDS.tenantA, row.id, { db: workerDb });
    expect(result).toEqual({ eventId: e.id, eventName: 'approval.decided' });
    const jobs =
      await tdb.admin`select data from pgboss.job where name = 'event.subscriber' and data->'envelope'->>'id' = ${e.id}`;
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.data.subscriberId).toBe('n8n-approval-decided');
    expect((await rowsOf(e.id))[0]!.replayed_at).not.toBeNull();
    const [a] =
      await tdb.admin`select actor_user_id, entity_id from audit_log where action = 'n8n_hook.replay' and entity_id = ${row.id}`;
    expect(a).toMatchObject({ actor_user_id: IDS.admin });

    // The same row cannot be replayed twice; the button is gone from the overview.
    await expect(
      replayHookDelivery(admin, IDS.tenantA, row.id, { db: workerDb })
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'already_replayed' });
    const after = await getHookDeliveryOverview(admin, IDS.tenantA, { db: workerDb });
    expect(after.deliveries.find((d) => d.id === row.id)?.canReplay).toBe(false);
  });

  it('SPEC-4-S1-02 section 10: only the newest failed attempt can be replayed; delivered rows cannot', async () => {
    const e = event('call.missed', {
      callId: 'c3',
      contactId: 'k3',
      outcome: 'voicemail',
      startedAt: 'x'
    });
    const first = await failOnce(e);
    const second = await failOnce(e);
    await expect(
      replayHookDelivery(admin, IDS.tenantA, first.id, { db: workerDb })
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'superseded' });

    register(204);
    const ok = event('call.missed', {
      callId: 'c4',
      contactId: 'k4',
      outcome: 'no_answer',
      startedAt: 'x'
    });
    await deliver(ok, subscriberOf('call.missed'));
    const [delivered] = await rowsOf(ok.id);
    await expect(
      replayHookDelivery(admin, IDS.tenantA, delivered!.id, { db: workerDb })
    ).rejects.toMatchObject({ code: 'CONFLICT', message: 'not_failed' });
    await expect(
      replayHookDelivery(admin, IDS.tenantA, second.id, { db: workerDb })
    ).resolves.toMatchObject({ eventId: e.id });
  });

  it('SPEC-4-S1-02 section 10: a VA, a client owner and another tenant cannot replay', async () => {
    const e = event('appointment.no_show', {
      appointmentId: 'a3',
      resourceId: 'r',
      serviceId: 's'
    });
    const row = await failOnce(e);
    for (const caller of [va, owner]) {
      await expect(
        replayHookDelivery(caller, IDS.tenantA, row.id, { db: workerDb })
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        getHookDeliveryOverview(caller, IDS.tenantA, { db: workerDb })
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    // Tenant B's admin view cannot see or replay tenant A's row.
    await expect(
      replayHookDelivery(admin, IDS.tenantB, row.id, { db: workerDb })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      replayHookDelivery(admin, IDS.tenantA, 'not-a-uuid', { db: workerDb })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await rowsOf(e.id))[0]!.replayed_at).toBeNull();
  });

  it('SPEC-4-S1-02 section 11: more than three failures in an hour turn the alert on, per tenant, for the system role only', async () => {
    const before = await getHookDeliveryOverview(admin, IDS.tenantA, { db: workerDb });
    // The earlier tests in this file already failed several pushes within the hour.
    expect(before.failuresLastHour).toBeGreaterThan(HOOK_FAILURE_ALERT_PER_HOUR);
    expect(before.alerting).toBe(true);
    const later = await getHookDeliveryOverview(admin, IDS.tenantA, {
      db: workerDb,
      now: new Date(Date.now() + 2 * 3_600_000)
    });
    expect(later).toMatchObject({ failuresLastHour: 0, alerting: false });

    const counts = await tdb.worker.begin(async (tx) => {
      await tx`select set_config('app.role', 'system', true)`;
      return tx`select tenant_id, failures from hook_failure_tenants(now() - interval '1 hour')`;
    });
    expect(counts).toHaveLength(1);
    expect(counts[0]).toMatchObject({ tenant_id: IDS.tenantA, failures: before.failuresLastHour });

    await expect(
      tdb.worker.begin(async (tx) => {
        await tx`select set_config('app.tenant_id', ${IDS.tenantA}, true), set_config('app.role', 'owner', true)`;
        return tx`select * from hook_failure_tenants(now() - interval '1 hour')`;
      })
    ).rejects.toMatchObject({ code: '42501' });
  });
});
