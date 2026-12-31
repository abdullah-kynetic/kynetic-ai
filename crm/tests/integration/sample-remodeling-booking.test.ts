import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPublicPage, publicSlots } from '@/server/booking-public';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { SAMPLE_BATCH, SAMPLE_SLUG } from '@/server/demo/sample-remodeling';
import { removeSampleRemodeling, seedSampleRemodeling } from '@/server/demo/sample-remodeling-seed';
import { seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-DEMO-D09: the booking page for the sample tenant. Booking itself is never exercised.
let tdb: TestDatabase;
let db: Db;
const NOW = new Date('2030-03-01T00:00:00Z');
const tenantId = async () =>
  (await tdb.admin`select id from tenants where slug = ${SAMPLE_SLUG}`)[0]!.id as string;
const owned = async (table: string, id: string) =>
  Number(
    (await tdb.admin.unsafe(`select count(*)::int n from ${table} where tenant_id = $1`, [id]))[0]!
      .n
  );

beforeAll(async () => {
  tdb = await createTestDatabase();
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real',
    BOOKING_PUBLIC_ENABLED: 'true'
  });
  resetEnvCacheForTests();
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  await seedSampleRemodeling(tdb.admin, { apply: true, now: NOW });
});
afterAll(async () => tdb?.drop());

describe('SPEC-DEMO-D09 the sample booking page', () => {
  it('SPEC-DEMO-D09 the sample tenant has one public 90-minute consultation service', async () => {
    const page = await loadPublicPage({ slug: SAMPLE_SLUG }, { db });
    expect(page).not.toBeNull();
    expect(page!.name).toBe('Sample Remodeling Co.');
    expect(page!.services).toHaveLength(1);
    expect(page!.services[0]).toMatchObject({
      slug: 'design-consultation',
      name: 'In-home design consultation',
      durationMinutes: 90
    });
  });

  it('SPEC-DEMO-D09 slots follow the sample hours: weekdays and Saturday morning, never Sunday', async () => {
    const page = (await loadPublicPage({ slug: SAMPLE_SLUG }, { db }))!;
    const from = new Date('2030-03-04T00:00:00Z'); // a Monday
    const slots = await publicSlots(
      page,
      page.services[0]!.id,
      from,
      new Date(from.getTime() + 7 * 86_400_000),
      { db, now: NOW }
    );
    expect(slots.length).toBeGreaterThan(10);
    const local = slots.map((s) => {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Chicago',
        weekday: 'short',
        hour: 'numeric',
        minute: 'numeric',
        hourCycle: 'h23'
      }).formatToParts(new Date(s));
      const get = (t: string) => parts.find((p) => p.type === t)!.value;
      return { day: get('weekday'), mins: Number(get('hour')) * 60 + Number(get('minute')) };
    });
    expect(local.some((s) => s.day === 'Sun')).toBe(false);
    for (const s of local.filter((x) => x.day === 'Sat')) {
      expect(s.mins).toBeGreaterThanOrEqual(8 * 60);
      expect(s.mins + 90).toBeLessThanOrEqual(12 * 60);
    }
    for (const s of local.filter((x) => !['Sat', 'Sun'].includes(x.day))) {
      expect(s.mins).toBeGreaterThanOrEqual(7 * 60);
      expect(s.mins + 90).toBeLessThanOrEqual(17 * 60);
    }
  });

  it('SPEC-DEMO-D09 seeding again adds no second service, and removing leaves none behind', async () => {
    const id = await tenantId();
    await seedSampleRemodeling(tdb.admin, { apply: true, now: NOW });
    expect(await owned('services', id)).toBe(1);
    expect(await owned('resources', id)).toBe(1);
    expect(await owned('service_resources', id)).toBe(1);
    expect(await owned('availability_rules', id)).toBe(6);
    await removeSampleRemodeling(tdb.admin, { apply: true });
    for (const t of ['services', 'resources', 'service_resources', 'availability_rules'])
      expect(await owned(t, id), t).toBe(0);
    const [{ n }] = await tdb.admin`select count(*)::int n from demo_seed_records
      where tenant_id = ${id} and seed_batch = ${SAMPLE_BATCH}`;
    expect(Number(n)).toBe(0);
    expect(await loadPublicPage({ slug: SAMPLE_SLUG }, { db })).toBeNull();
  });
});
