import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkStreamAllowed,
  evaluateStream,
  platformUsageView,
  recordPlatformSend,
  recordStreamCounts,
  resumeStream
} from '@/server/email';
import { createDb } from '@/server/db/client';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let db: TestDatabase;
let workerDb: ReturnType<typeof createDb>;
const sys = (tenantId: string) => ({ tenantId, role: 'system' as const });
const NOW = new Date('2026-12-16T12:00:00Z');

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  await seedTwoTenants(db.admin);
  workerDb = createDb(db.worker);
  process.env.APP_BASE_URL = 'http://localhost:3000';
  process.env.DATABASE_URL = db.urls.app;
  process.env.DATABASE_URL_WORKER = db.urls.worker;
  process.env.DATABASE_URL_AUTH = db.authUrl;
  process.env.BETTER_AUTH_SECRET = 'x'.repeat(32);
  process.env.APP_ENCRYPTION_KEY = 'y'.repeat(32);
});
afterAll(async () => {
  await db?.drop();
});

const opts = { db: undefined as unknown as ReturnType<typeof createDb>, now: NOW, autopause: true };

describe('SPEC-6-06 stream health', () => {
  it('SPEC-6-06-A1 and A3 crossing the complaint line pauses marketing, the gate check denies it, system still allowed', async () => {
    const o = { ...opts, db: workerDb };
    await recordStreamCounts(sys(IDS.tenantA), 'marketing', { sent: 1000, complained: 2 }, o);
    const r = await evaluateStream(sys(IDS.tenantA), 'marketing', o);
    expect(r).toMatchObject({ state: 'paused', changed: true, reason: 'complaint_rate' });
    expect(await checkStreamAllowed(sys(IDS.tenantA), 'marketing', { db: workerDb })).toEqual({
      ok: false,
      reason: 'email_paused'
    });
    expect(await checkStreamAllowed(sys(IDS.tenantA), 'system', { db: workerDb })).toEqual({
      ok: true
    });
  });

  it('SPEC-6-06-A7 running the check twice creates one event', async () => {
    const o = { ...opts, db: workerDb };
    const again = await evaluateStream(sys(IDS.tenantA), 'marketing', o);
    expect(again.changed).toBe(false);
    const ev =
      await db.admin`select 1 from pgboss.job where name = 'event.dispatch' and data->>'name' = 'email.stream_paused' and data->>'tenantId' = ${IDS.tenantA}`;
    expect(ev).toHaveLength(1);
  });

  it('SPEC-6-06-A6 tenant B is untouched by tenant A', async () => {
    expect(await checkStreamAllowed(sys(IDS.tenantB), 'marketing', { db: workerDb })).toEqual({
      ok: true
    });
    const rows =
      await db.admin`select 1 from email_stream_stats where tenant_id = ${IDS.tenantB} and stream = 'marketing'`;
    expect(rows).toHaveLength(0);
  });

  it('SPEC-6-06-A4 only platform staff with a note can resume', async () => {
    const o = { db: workerDb, now: NOW };
    await expect(
      resumeStream({ ...sys(IDS.tenantA), role: 'owner' }, 'marketing', 'please', o)
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      resumeStream({ ...sys(IDS.tenantA), role: 'admin' }, 'marketing', '  ', o)
    ).rejects.toThrow(/note/);
    await resumeStream({ ...sys(IDS.tenantA), role: 'admin' }, 'marketing', 'list cleaned', o);
    expect(await checkStreamAllowed(sys(IDS.tenantA), 'marketing', { db: workerDb })).toEqual({
      ok: true
    });
  });

  it('SPEC-6-06-A9 the admin view shows use against both limits and the upgrade reason', async () => {
    await recordPlatformSend('system', 30, { db: workerDb, now: NOW });
    await recordPlatformSend('marketing', 65, { db: workerDb, now: NOW });
    const v = await platformUsageView({ db: workerDb, now: NOW });
    expect(v.today).toMatchObject({ system: 30, marketing: 65, total: 95, limit: 100 });
    expect(v.month).toEqual({ total: 95, limit: 3000 });
    expect(v.marketingRemainingToday).toBe(0);
    expect(v.systemRemainingToday).toBe(5);
    expect(v.upgradeReasons).toContain('system_reserve_used');
  });
});
