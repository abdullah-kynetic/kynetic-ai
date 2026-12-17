import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { bookAppointment, updateAppointment } from '@/server/appointments';
import { AppError } from '@/server/errors';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-2-04 section 5: a calendar move sends the updatedAt it last saw. Two staff moving the same
// appointment cannot overwrite each other silently: the second, stale move is refused.

let tdb: TestDatabase;
let db: Db;
const day = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
const at = (h: number) => new Date(`${day}T${String(h).padStart(2, '0')}:00:00Z`);

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  await tdb.admin`delete from appointments`;
  const w = [{ open: '06:00', close: '20:00' }];
  const hours = { mon: w, tue: w, wed: w, thu: w, fri: w, sat: w, sun: w };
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
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

describe('SPEC-2-04 optimistic concurrency', () => {
  it('SPEC-2-04-A5 a stale updatedAt update is refused and changes nothing', async () => {
    const booked = await bookAppointment(
      ctx.ownerA(),
      { startsAt: at(9), endsAt: at(10) },
      { db, bookedBy: 'user' }
    );
    const seen = booked.updatedAt;

    // Staff 1 moves it with the version they saw: accepted.
    const moved = await updateAppointment(
      ctx.ownerA(),
      booked.id,
      { startsAt: at(11), endsAt: at(12) },
      { db, expectedUpdatedAt: seen }
    );
    expect(new Date(moved.startsAt).toISOString()).toBe(at(11).toISOString());
    expect(moved.updatedAt).not.toBe(seen);

    // Staff 2 still has the old version on screen: refused with CONFLICT stale_version.
    const stale = updateAppointment(
      ctx.staffA(),
      booked.id,
      { startsAt: at(14), endsAt: at(15) },
      { db, expectedUpdatedAt: seen }
    );
    await expect(stale).rejects.toBeInstanceOf(AppError);
    await expect(stale).rejects.toMatchObject({ code: 'CONFLICT', message: 'stale_version' });
    const [row] = await tdb.admin`select starts_at from appointments where id = ${booked.id}`;
    expect(new Date(row.starts_at).toISOString()).toBe(at(11).toISOString());

    // With the fresh version the same move goes through.
    const fresh = await updateAppointment(
      ctx.staffA(),
      booked.id,
      { startsAt: at(14), endsAt: at(15) },
      { db, expectedUpdatedAt: moved.updatedAt }
    );
    expect(new Date(fresh.startsAt).toISOString()).toBe(at(14).toISOString());
    void IDS;
  });

  it('SPEC-2-04-A5 a malformed version is a validation error, not a silent overwrite', async () => {
    const booked = await bookAppointment(
      ctx.ownerA(),
      { startsAt: at(16), endsAt: at(17) },
      { db, bookedBy: 'user' }
    );
    await expect(
      updateAppointment(
        ctx.ownerA(),
        booked.id,
        { status: 'completed' },
        {
          db,
          expectedUpdatedAt: 'not-a-time'
        }
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
