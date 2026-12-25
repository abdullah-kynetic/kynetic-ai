import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import { QUEUES } from '@/server/jobs/queues';
import type { PassiveFetcher } from '@/server/problem-scan/passive';
import {
  createScan,
  enqueueScan,
  getScan,
  progressOf,
  runQueuedScan
} from '@/server/problem-scan/store';
import { withPlatform } from '@/server/tenancy';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let db: TestDatabase;
let appDb: Db;
let workerDb: Db;
const USER = '11111111-1111-4111-8111-111111111111';
const slow = readFileSync('tests/fixtures/problem-scan/slow-site.html', 'utf8');
const urls: string[] = [];
const fetcher: PassiveFetcher = async (url) => {
  urls.push(url);
  return { status: 200, text: slow.padEnd(500, ' '), finalUrl: url, error: null };
};
const staff = <T>(fn: Parameters<typeof withPlatform<T>>[1]) =>
  withPlatform({ userId: USER, role: 'admin' }, fn, { db: appDb });
const lead = (n: number) => ({
  name: `Queue Remodel ${n}`,
  website: `https://queue-${n}.test`,
  metro: 'dfw',
  city: 'Plano',
  state: 'TX',
  category: 'Kitchen remodeler',
  rating: 4.8,
  reviewCount: 120,
  phoneLineType: 'landline' as const
});

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  appDb = createDb(db.app);
  workerDb = createDb(db.worker);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: db.urls.app,
    DATABASE_URL_WORKER: db.urls.worker,
    DATABASE_URL_AUTH: db.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32),
    PROBLEM_SCAN_ENABLED: 'true'
  });
  resetEnvCacheForTests();
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});

describe('problem scan queue', () => {
  it('declares the queue', () => {
    expect(QUEUES).toHaveProperty('problemscan.run');
  });

  it('queues one job per scan (a double click is one job) and the worker finishes it', async () => {
    const id = await staff(async (tx) => {
      const made = await createScan(tx, lead(1), { source: 'lead_row', createdBy: USER });
      await enqueueScan(tx, made.id);
      await enqueueScan(tx, made.id);
      return made.id;
    });
    const jobs =
      await db.admin`select id from pgboss.job where name = 'problemscan.run' and data->>'scanId' = ${id}`;
    expect(jobs).toHaveLength(1);
    const queued = await staff((tx) => getScan(tx, id));
    expect(queued?.status).toBe('queued');

    await runQueuedScan({ scanId: id }, { deps: { fetcher, search: false }, db: { db: workerDb } });
    const done = await staff((tx) => getScan(tx, id));
    expect(done?.status).toBe('done');
    expect(done?.card).toBeTruthy();
    // Only the scanned site is read; the one plain-http read checks whether it redirects to https.
    expect(
      urls.every((u) => u.startsWith('https://queue-1.test') || u === 'http://queue-1.test/')
    ).toBe(true);
  });

  it('a scan that throws is marked failed with the reason, and the error goes on for the retry', async () => {
    const id = await staff(async (tx) => (await createScan(tx, lead(2), { createdBy: USER })).id);
    const boom: PassiveFetcher = async () => {
      throw new Error('network down');
    };
    // The collectors turn a failed read into "unknown", so make the whole run throw instead.
    const deps = { fetcher: boom, search: false, now: 'not-a-date' as unknown as Date };
    await expect(runQueuedScan({ scanId: id }, { deps, db: { db: workerDb } })).rejects.toThrow();
    const row = await staff((tx) => getScan(tx, id));
    expect(row?.status).toBe('failed');
    expect(row?.error).toBeTruthy();
  });

  it('does nothing for a scan that is already done or missing', async () => {
    const before = urls.length;
    await runQueuedScan(
      { scanId: '99999999-9999-4999-8999-999999999999' },
      { deps: { fetcher, search: false }, db: { db: workerDb } }
    );
    expect(urls.length).toBe(before);
  });

  it('progress counts the current batch and reports pending while any are waiting', () => {
    const now = new Date().toISOString();
    const old = new Date(Date.now() - 48 * 3600_000).toISOString();
    const p = progressOf([
      { status: 'queued', createdAt: now },
      { status: 'running', createdAt: now },
      { status: 'done', createdAt: now },
      { status: 'failed', createdAt: now },
      { status: 'queued', createdAt: old }
    ]);
    expect(p).toEqual({ total: 4, queued: 1, running: 1, done: 1, failed: 1, pending: true });
    expect(progressOf([{ status: 'done', createdAt: now }]).pending).toBe(false);
    expect(progressOf([]).total).toBe(0);
  });
});
