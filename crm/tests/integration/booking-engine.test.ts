import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import {
  bookAppointment,
  cancelAppointment,
  listServiceSlots,
  updateAppointment
} from '@/server/appointments';
import { withTenant } from '@/server/tenancy';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-2-01 integration acceptance: concurrency, the database constraint, backfill, isolation.
let tdb: TestDatabase;
let db: Db;
let svcA: string;
const day = '2030-03-04'; // Monday
const at = (hhmm: string) => new Date(`${day}T${hhmm}:00.000Z`);
const NOW = new Date('2030-03-01T00:00:00Z');

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  await tdb.admin`delete from appointments`;
  const w = { open: '09:00', close: '17:00' };
  const hours = { mon: [w], tue: [w], wed: [w], thu: [w], fri: [w] };
  await tdb.admin`update tenants set business_hours = ${tdb.admin.json(hours)}, timezone = 'UTC'`;
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  const [s] = await tdb.admin`select id from services where tenant_id = ${IDS.tenantA}`;
  svcA = s.id;
  await tdb.admin`update services set min_notice_minutes = 0, slot_step_minutes = 30, buffer_after_minutes = 0
    where tenant_id = ${IDS.tenantA}`;
}, 120_000);
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});

describe('booking engine (SPEC-2-01)', () => {
  it('SPEC-2-01-A1 20 parallel requests for one slot create exactly one appointment', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        bookAppointment(ctx.ownerA(), { startsAt: at('10:00'), serviceId: svcA }, { db, now: NOW })
      )
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(rejected).toHaveLength(19);
    expect(
      rejected.every((r) => r.reason.code === 'CONFLICT' && r.reason.message === 'slot_taken')
    ).toBe(true);
    const [{ n }] =
      await tdb.admin`select count(*)::int n from appointments where tenant_id = ${IDS.tenantA} and status <> 'cancelled'`;
    expect(n).toBe(1);
    await tdb.admin`delete from appointments`;
  });

  it('SPEC-2-01-A7 a direct SQL overlap insert fails with 23P01, bypassing app code', async () => {
    const [{ resource_id: rid }] = await tdb.admin`
      insert into appointments (tenant_id, starts_at, ends_at, booked_by)
      values (${IDS.tenantA}, ${at('09:00')}, ${at('10:00')}, 'user') returning resource_id`;
    await expect(
      tdb.admin`insert into appointments (tenant_id, resource_id, starts_at, ends_at, booked_by)
        values (${IDS.tenantA}, ${rid}, ${at('09:30')}, ${at('10:30')}, 'user')`
    ).rejects.toMatchObject({ code: '23P01' });
    // a cancelled row never blocks
    await tdb.admin`update appointments set status = 'cancelled' where tenant_id = ${IDS.tenantA}`;
    await tdb.admin`insert into appointments (tenant_id, resource_id, starts_at, ends_at, booked_by)
      values (${IDS.tenantA}, ${rid}, ${at('09:30')}, ${at('10:30')}, 'user')`;
    await tdb.admin`delete from appointments`;
  });

  it('SPEC-2-01-A6 slot list honours the booked block and its buffer', async () => {
    await tdb.admin`update services set buffer_after_minutes = 30, duration_minutes = 60 where id = ${svcA}`;
    await bookAppointment(
      ctx.ownerA(),
      { startsAt: at('10:00'), serviceId: svcA },
      { db, now: NOW }
    );
    const slots = await listServiceSlots(
      ctx.ownerA(),
      { serviceId: svcA, from: at('09:00'), to: at('14:00') },
      { db, now: NOW }
    );
    const starts = slots.map((s) => s.startsAt.toISOString().slice(11, 16));
    // booked 10:00-11:00 plus 30 min after = block until 11:30. A 09:00 visit would need until 10:30: blocked.
    expect(starts).not.toContain('09:00');
    expect(starts).toContain('11:30');
    expect(starts).not.toContain('10:00');
    expect(starts).not.toContain('11:00');
    await tdb.admin`update services set buffer_after_minutes = 0 where id = ${svcA}`;
    await tdb.admin`delete from appointments`;
  });

  it('SPEC-2-01-A11 callers without serviceId or resourceId keep working', async () => {
    await tdb.admin`delete from appointments`;
    const a = await bookAppointment(
      ctx.ownerA(),
      { startsAt: at('13:00'), endsAt: at('14:00') },
      { db }
    );
    expect(a.resourceId).toBeTruthy();
    await expect(
      bookAppointment(ctx.ownerA(), { startsAt: at('13:30'), endsAt: at('14:30') }, { db })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const moved = await updateAppointment(
      ctx.ownerA(),
      a.id,
      { startsAt: at('15:00'), endsAt: at('16:00') },
      { db }
    );
    expect(new Date(moved.blocksFrom).toISOString()).toBe(at('15:00').toISOString());
    await cancelAppointment(ctx.ownerA(), a.id, { db });
  });

  it('SPEC-2-01-A10 every tenant has a resource and the backfill guard refuses overlaps', async () => {
    const rows = await tdb.admin`select count(distinct tenant_id)::int n from resources`;
    expect(rows[0].n).toBe(2);
    const fs = await import('node:fs');
    const sql = fs.readFileSync('drizzle/1141_appointments_resource_exclusion.sql', 'utf8');
    const guard = sql.split('--> statement-breakpoint').find((p) => p.includes('DO $$'))!;
    await tdb.admin`delete from appointments`;
    await tdb.admin`alter table appointments drop constraint appointments_no_overlap`;
    const [{ resource_id: rid }] = await tdb.admin`
      insert into appointments (tenant_id, starts_at, ends_at, booked_by)
      values (${IDS.tenantA}, ${at('09:00')}, ${at('10:00')}, 'user') returning resource_id`;
    await tdb.admin`insert into appointments (tenant_id, resource_id, starts_at, ends_at, booked_by)
      values (${IDS.tenantA}, ${rid}, ${at('09:30')}, ${at('10:30')}, 'user')`;
    await expect(tdb.admin.unsafe(guard)).rejects.toThrow(/overlapping appointment pairs/);
    await tdb.admin`delete from appointments`;
    await tdb.admin`alter table appointments add constraint appointments_no_overlap exclude using gist (
      tenant_id with =, resource_id with =, tstzrange(blocks_from, blocks_until, '[)') with &&
    ) where (status <> 'cancelled')`;
  });
});

describe('booking tables isolation (SPEC-2-01-I1..I7)', () => {
  const tables = [
    'resources',
    'services',
    'service_resources',
    'availability_rules',
    'availability_exceptions'
  ];
  it.each(tables.map((t, i) => [`SPEC-2-01-I${i + 1}`, t]))(
    '%s tenant B cannot read or write %s of tenant A',
    async (_id, t) => {
      const seen = await withTenant(
        ctx.ownerB(),
        (tx) => tx.execute(`select 1 from ${t} where tenant_id = '${IDS.tenantA}'` as never),
        { db }
      );
      expect((seen as unknown as unknown[]).length).toBe(0);
      await expect(
        withTenant(
          ctx.ownerB(),
          (tx) =>
            tx
              .execute(`delete from ${t} where tenant_id = '${IDS.tenantA}'` as never)
              .then((r) => (r as unknown as { count: number }).count),
          { db }
        )
      ).resolves.toBe(0);
    }
  );

  it('SPEC-2-01-I6 a service_resources link across tenants is refused by the composite foreign key', async () => {
    const [svc] = await tdb.admin`select id from services where tenant_id = ${IDS.tenantA}`;
    const [res] =
      await tdb.admin`select id from resources where tenant_id = ${IDS.tenantB} limit 1`;
    await expect(
      tdb.admin`insert into service_resources (tenant_id, service_id, resource_id) values (${IDS.tenantA}, ${svc.id}, ${res.id})`
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('SPEC-2-01-I7 the exclusion constraint does not fire across tenants', async () => {
    await tdb.admin`delete from appointments`;
    await tdb.admin`insert into appointments (tenant_id, starts_at, ends_at, booked_by) values (${IDS.tenantA}, ${at('09:00')}, ${at('10:00')}, 'user')`;
    await tdb.admin`insert into appointments (tenant_id, starts_at, ends_at, booked_by) values (${IDS.tenantB}, ${at('09:00')}, ${at('10:00')}, 'user')`;
    const [{ n }] = await tdb.admin`select count(*)::int n from appointments`;
    expect(n).toBe(2);
  });
});
