import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderError } from '@/server/adapters/errors';
import { listServiceSlots } from '@/server/appointments/scheduling';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import {
  FakeExternalCalendarProvider,
  listCalendarConnections,
  pullConnection,
  resolveExternalCalendarProvider,
  runCalendarPullSweep,
  saveCalendarConnection
} from '@/server/external-calendar';
import { stopJobs } from '@/server/jobs';
import { withTenant } from '@/server/tenancy';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-2-05, busy-time half: Google busy time blocks portal slots and never becomes an appointment.
// The provider is an in-memory fake; nothing leaves the process. Synthetic data only.
let tdb: TestDatabase;
let appDb: Db;
let workerDb: Db;
let service: string;
let resource: string;
let otherResource: string;
const NOW = new Date('2030-03-01T00:00:00Z');
const DAY = { from: new Date('2030-03-04T00:00:00Z'), to: new Date('2030-03-05T00:00:00Z') };
const TOKEN = 'ya29.synthetic-access-token-never-real';
let n = 0;
const sys = (tenantId: string = IDS.tenantA) => ({ tenantId, role: 'system' as const });

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  const w = { open: '09:00', close: '17:00' };
  await tdb.admin`update tenants set business_hours = ${tdb.admin.json({ mon: [w] })}, timezone = 'UTC', status = 'active'`;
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
  resetEnvCacheForTests();
  const [r] =
    await tdb.admin`insert into resources (tenant_id, name, user_id) values (${IDS.tenantA}, 'gcal-staff', ${IDS.ownerA}) returning id`;
  resource = r!.id;
  const [o] =
    await tdb.admin`insert into resources (tenant_id, name) values (${IDS.tenantA}, 'gcal-other') returning id`;
  otherResource = o!.id;
  const [s] =
    await tdb.admin`insert into services (tenant_id, slug, name, duration_minutes, min_notice_minutes, slot_step_minutes)
    values (${IDS.tenantA}, 'gcal-visit', 'Visit', 60, 0, 60) returning id`;
  service = s!.id;
  await tdb.admin`insert into service_resources (tenant_id, service_id, resource_id) values (${IDS.tenantA}, ${service}, ${resource})`;
}, 120_000);
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});
beforeEach(async () => {
  await tdb.admin`delete from external_calendar_connections`;
  await tdb.admin`delete from tenant_secrets where provider = 'google_calendar'`;
});

async function connect(tenantId = IDS.tenantA, resourceId = resource) {
  n += 1;
  return (
    await saveCalendarConnection(
      tenantId,
      {
        userId: tenantId === IDS.tenantA ? IDS.ownerA : IDS.ownerB,
        resourceId,
        calendarId: `staff${n}@example.test`,
        accountEmail: `staff${n}@example.test`,
        token: TOKEN
      },
      { db: workerDb }
    )
  ).id;
}
const calendarOf = async (id: string) =>
  (await tdb.admin`select calendar_id from external_calendar_connections where id = ${id}`)[0]!
    .calendar_id as string;
const slots = () =>
  listServiceSlots(sys(), { serviceId: service, ...DAY }, { db: appDb, now: NOW }).then((s) =>
    s.map((x) => x.startsAt.toISOString().slice(11, 16))
  );
const fake = () => {
  const f = new FakeExternalCalendarProvider();
  f.expectedToken = TOKEN;
  return f;
};

describe('SPEC-2-05 external calendar busy time', () => {
  it('SPEC-2-05-A3 a Google busy block removes slots from availability and never inserts an appointment', async () => {
    const before = await slots();
    expect(before).toContain('10:00');
    const id = await connect();
    const cal = fake();
    cal.add(await calendarOf(id), {
      externalEventId: 'evt-dentist',
      startsAt: new Date('2030-03-04T10:15:00Z'),
      endsAt: new Date('2030-03-04T10:45:00Z')
    });
    // Free time (transparent) and cancelled events block nothing.
    cal.add(await calendarOf(id), {
      externalEventId: 'evt-free',
      startsAt: new Date('2030-03-04T13:00:00Z'),
      endsAt: new Date('2030-03-04T14:00:00Z'),
      transparency: 'transparent'
    });
    cal.add(await calendarOf(id), {
      externalEventId: 'evt-gone',
      startsAt: new Date('2030-03-04T15:00:00Z'),
      endsAt: new Date('2030-03-04T16:00:00Z'),
      cancelled: true
    });
    const appts = async () =>
      (
        await tdb.admin`select count(*)::int n from appointments where tenant_id = ${IDS.tenantA}`
      )[0]!.n as number;
    const apptsBefore = await appts();

    const r = await pullConnection(IDS.tenantA, id, { provider: cal, db: workerDb, now: NOW });
    expect(r).toMatchObject({ status: 'synced', blocks: 1, changed: true });
    const after = await slots();
    expect(after).not.toContain('10:00');
    expect(after).toContain('13:00');
    expect(after).toContain('15:00');
    expect(await appts()).toBe(apptsBefore);

    // Pulling again is idempotent; a block removed in Google frees the slot.
    expect(
      await pullConnection(IDS.tenantA, id, { provider: cal, db: workerDb, now: NOW })
    ).toMatchObject({ status: 'synced', blocks: 1, changed: false });
    expect(
      (
        await tdb.admin`select count(*)::int n from external_busy_blocks where connection_id = ${id}`
      )[0]!.n
    ).toBe(1);
    cal.events.set(await calendarOf(id), []);
    await pullConnection(IDS.tenantA, id, { provider: cal, db: workerDb, now: NOW });
    expect(await slots()).toContain('10:00');
  });

  it('SPEC-2-05-A3 busy time on one staff calendar does not block another resource', async () => {
    const id = await connect(IDS.tenantA, otherResource);
    const cal = fake();
    cal.add(await calendarOf(id), {
      startsAt: new Date('2030-03-04T09:00:00Z'),
      endsAt: new Date('2030-03-04T17:00:00Z')
    });
    await pullConnection(IDS.tenantA, id, { provider: cal, db: workerDb, now: NOW });
    expect(await slots()).toContain('09:00');
  });

  it('SPEC-2-05-A5 a revoked sign-in (401) sets needs_reauth, tells staff once and is not retried', async () => {
    const id = await connect();
    const cal = fake();
    cal.add(await calendarOf(id), {
      startsAt: new Date('2030-03-04T10:00:00Z'),
      endsAt: new Date('2030-03-04T11:00:00Z')
    });
    await pullConnection(IDS.tenantA, id, { provider: cal, db: workerDb, now: NOW });
    expect(await slots()).not.toContain('10:00');

    cal.failWith = new ProviderError('permanent', 'unauthorized', `Invalid token ${TOKEN}`);
    const notesBefore = (
      await tdb.admin`select count(*)::int n from notifications where tenant_id = ${IDS.tenantA}`
    )[0]!.n as number;
    // Does not throw, so the job is not retried.
    expect(
      await pullConnection(IDS.tenantA, id, { provider: cal, db: workerDb, now: NOW })
    ).toEqual({ status: 'needs_reauth' });
    const [row] =
      await tdb.admin`select status, last_error from external_calendar_connections where id = ${id}`;
    expect(row).toMatchObject({ status: 'needs_reauth' });
    expect(row!.last_error).not.toContain(TOKEN);
    const notes =
      await tdb.admin`select title, user_id from notifications where tenant_id = ${IDS.tenantA} order by created_at desc`;
    expect(notes.length - notesBefore).toBe(1);
    expect(notes[0]).toMatchObject({
      title: 'Sign in to Google again to keep syncing',
      user_id: IDS.ownerA
    });

    // The sweep skips it from now on: no retry loop, no second notice.
    const callsBefore = cal.calls.length;
    await runCalendarPullSweep({ provider: cal, db: workerDb, now: NOW, tenantIds: [IDS.tenantA] });
    await pullConnection(IDS.tenantA, id, { provider: cal, db: workerDb, now: NOW });
    expect(cal.calls.length).toBe(callsBefore);
    expect(
      (
        await tdb.admin`select count(*)::int n from notifications where tenant_id = ${IDS.tenantA}`
      )[0]!.n
    ).toBe(notesBefore + 1);
    // A calendar that needs a new sign-in stops blocking slots instead of using stale busy times.
    expect(await slots()).toContain('10:00');
  });

  it('SPEC-2-05-A5 a transient provider error is thrown for the job to retry and leaves the connection active', async () => {
    const id = await connect();
    const cal = fake();
    cal.failWith = new ProviderError('transient', 'rate_limited', 'slow down');
    await expect(
      pullConnection(IDS.tenantA, id, { provider: cal, db: workerDb, now: NOW })
    ).rejects.toThrow('slow down');
    const r = await runCalendarPullSweep({
      provider: cal,
      db: workerDb,
      now: NOW,
      tenantIds: [IDS.tenantA]
    });
    expect(r).toEqual({ pulled: 0, failed: 1 });
    const [row] =
      await tdb.admin`select status from external_calendar_connections where id = ${id}`;
    expect(row!.status).toBe('active');
  });

  it('SPEC-2-05-A8 stub mode gives no provider, so a sweep makes zero provider calls', async () => {
    await connect();
    const cal = fake();
    const make = vi.fn(() => cal);
    expect(
      resolveExternalCalendarProvider(
        { PROVIDER_MODE: 'stub', GOOGLE_CALENDAR_SYNC_ENABLED: true },
        make
      )
    ).toBeNull();
    expect(
      resolveExternalCalendarProvider(
        { PROVIDER_MODE: 'live', GOOGLE_CALENDAR_SYNC_ENABLED: false },
        make
      )
    ).toBeNull();
    expect(make).not.toHaveBeenCalled();
    // The worker's own path: the env in tests is stub, so the resolved provider is null.
    const mode = process.env.PROVIDER_MODE;
    process.env.PROVIDER_MODE = 'stub';
    process.env.GOOGLE_CALENDAR_SYNC_ENABLED = 'true';
    resetEnvCacheForTests();
    try {
      const provider = resolveExternalCalendarProvider(undefined, make);
      expect(provider).toBeNull();
      expect(
        await runCalendarPullSweep({ provider, db: workerDb, now: NOW, tenantIds: [IDS.tenantA] })
      ).toEqual({ pulled: 0, failed: 0 });
    } finally {
      delete process.env.GOOGLE_CALENDAR_SYNC_ENABLED;
      if (mode === undefined) delete process.env.PROVIDER_MODE;
      else process.env.PROVIDER_MODE = mode;
      resetEnvCacheForTests();
    }
    expect(cal.calls).toHaveLength(0);
    expect(make).not.toHaveBeenCalled();
    // Live mode with the flag on is the only way a provider is made.
    expect(
      resolveExternalCalendarProvider(
        { PROVIDER_MODE: 'live', GOOGLE_CALENDAR_SYNC_ENABLED: true },
        make
      )
    ).toBe(cal);
  });

  it('SPEC-2-05-A9 the token is stored encrypted, passed only to the provider, and never in rows, errors or logs', async () => {
    const logs: string[] = [];
    const spies = (['log', 'info', 'warn', 'error'] as const).map((k) =>
      vi.spyOn(console, k).mockImplementation((...a: unknown[]) => {
        logs.push(JSON.stringify(a));
      })
    );
    try {
      const id = await connect();
      const cal = fake();
      await pullConnection(IDS.tenantA, id, { provider: cal, db: workerDb, now: NOW });
      expect(cal.calls.at(-1)!.tokenMatched).toBe(true);
      const [secret] =
        await tdb.admin`select ciphertext from tenant_secrets where provider = 'google_calendar' and name = ${'conn:' + id}`;
      expect(Buffer.from(secret!.ciphertext).toString('utf8')).not.toContain(TOKEN);
      const [conn] =
        await tdb.admin`select row_to_json(c)::text j from external_calendar_connections c where id = ${id}`;
      expect(conn!.j).not.toContain(TOKEN);

      cal.failWith = new ProviderError('transient', 'server_error', `upstream said ${TOKEN}`);
      await runCalendarPullSweep({
        provider: cal,
        db: workerDb,
        now: NOW,
        tenantIds: [IDS.tenantA]
      });
      cal.failWith = new ProviderError('permanent', 'forbidden', `bad scope for ${TOKEN}`);
      expect(
        await pullConnection(IDS.tenantA, id, { provider: cal, db: workerDb, now: NOW })
      ).toEqual({ status: 'error', code: 'permanent:forbidden' });
      const [after] =
        await tdb.admin`select row_to_json(c)::text j from external_calendar_connections c where id = ${id}`;
      expect(after!.j).not.toContain(TOKEN);
      const notes =
        await tdb.admin`select coalesce(string_agg(title || ' ' || coalesce(body, ''), ' '), '') t from notifications`;
      expect(notes[0]!.t).not.toContain(TOKEN);
      // What screens read has no token field at all.
      const listed = await withTenant(sys(), (tx) => listCalendarConnections(tx), { db: appDb });
      expect(JSON.stringify(listed)).not.toContain(TOKEN);
      expect(Object.keys(listed[0]!)).not.toContain('token');
      expect(logs.join('\n')).not.toContain(TOKEN);
      expect(logs.join('\n')).toContain('calendar.pull failed');
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  it('SPEC-2-05-I5 a pull for tenant B never writes busy blocks for tenant A, and B cannot read A blocks', async () => {
    const a = await connect(IDS.tenantA);
    const cal = fake();
    cal.add(await calendarOf(a), {
      startsAt: new Date('2030-03-04T10:00:00Z'),
      endsAt: new Date('2030-03-04T11:00:00Z')
    });
    // Tenant B's worker cannot see tenant A's connection, so the pull finds nothing to do.
    expect(await pullConnection(IDS.tenantB, a, { provider: cal, db: workerDb, now: NOW })).toEqual(
      {
        status: 'skipped',
        reason: 'not_found'
      }
    );
    expect(cal.calls).toHaveLength(0);
    expect(
      (
        await tdb.admin`select count(*)::int n from external_busy_blocks where connection_id = ${a}`
      )[0]!.n
    ).toBe(0);
    await pullConnection(IDS.tenantA, a, { provider: cal, db: workerDb, now: NOW });
    const seenByB = await withTenant(
      sys(IDS.tenantB),
      (tx) => tx.execute<{ n: number }>(sql`select count(*)::int n from external_busy_blocks`),
      { db: appDb }
    );
    expect(Number(Array.from(seenByB)[0]!.n)).toBe(0);
    // Inserting a block for another tenant's connection is refused by RLS and the composite key.
    await expect(
      withTenant(
        sys(IDS.tenantB),
        (tx) =>
          tx.execute(
            sql`insert into external_busy_blocks (tenant_id, connection_id, external_event_id, starts_at, ends_at)
                values (${IDS.tenantB}, ${a}, 'x', now(), now() + interval '1 hour')`
          ),
        { db: appDb }
      )
    ).rejects.toThrow();
  });
});
