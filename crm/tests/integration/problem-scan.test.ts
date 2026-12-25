import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const ENV = { PROBLEM_SCAN_ENABLED: true, DEMO_GENERATOR_ENABLED: true };
vi.mock('@/server/env', () => ({ getEnv: () => ENV }));

import { createDb, type Db } from '@/server/db/client';
import {
  cardWithRank,
  createScan,
  executeScan,
  latestForProspect,
  listScans,
  rankScans
} from '@/server/problem-scan/store';
import { demoPrefill, toDemoCard } from '@/server/problem-scan/card';
import type { PassiveFetcher } from '@/server/problem-scan/passive';
import type { ScanInput } from '@/server/problem-scan/types';
import { withPlatform } from '@/server/tenancy';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
let appDb: Db;
const USER = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-25T12:00:00Z');
const staff = <T>(fn: (tx: Parameters<Parameters<typeof withPlatform>[1]>[0]) => Promise<T>) =>
  withPlatform({ userId: USER, role: 'admin' }, fn, { db: appDb });

const slow = readFileSync('tests/fixtures/problem-scan/slow-site.html', 'utf8');
const good = readFileSync('tests/fixtures/problem-scan/good-site.html', 'utf8');
const calls: string[] = [];
const fetcher: PassiveFetcher = async (url) => {
  calls.push(url);
  const host = new URL(url).hostname;
  const text = host.startsWith('slow') ? slow : host.startsWith('good') ? good : '';
  return { status: text ? 200 : 404, text: text.padEnd(500, ' '), finalUrl: url, error: null };
};
const lead = (name: string, site: string, over: Partial<ScanInput> = {}): ScanInput => ({
  name,
  website: `https://${site}.test`,
  metro: 'dfw',
  city: 'Plano',
  state: 'TX',
  category: 'Kitchen remodeler',
  rating: 4.8,
  reviewCount: 120,
  phoneLineType: 'landline',
  ...over
});

beforeAll(async () => {
  tdb = await createTestDatabase();
  appDb = createDb(tdb.app);
});
afterAll(async () => {
  await tdb?.drop();
});

const PROSPECT = '33333333-3333-4333-8333-333333333333';
const scan = (input: ScanInput, over: { prospectId?: string } = {}) =>
  staff(async (tx) => {
    const made = await createScan(tx, input, { createdBy: USER, prospectId: over.prospectId });
    return executeScan(tx, made.id, { fetcher, search: false, now: NOW });
  });

describe('problem scan store', () => {
  it('scans one business, stores evidence (URL, date) per collector and saves the problem card', async () => {
    const row = await scan(lead('Slow Kitchens', 'slow-one'), { prospectId: PROSPECT });
    expect(row.status).toBe('done');
    expect(row.fitPassed).toBe(true);
    const signals = row.signals as Record<string, { evidence: { url: string; date: string }[] }>;
    expect(signals.site.evidence[0]).toMatchObject({
      url: 'https://slow-one.test',
      date: '2026-12-25'
    });
    expect(row.mainProblem).toBe('P8'); // the fixture site has no mobile viewport tag (Strong)
    const card = row.card as unknown as {
      primary: { id: string; evidence: unknown[] };
      estimateLine: string;
    };
    expect(card.primary.id).toBe('P8');
    expect(card.primary.evidence.length).toBeGreaterThan(0);
    expect(card.estimateLine).toBe(
      'Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary.'
    );
    // Only the scanned site is read; the one plain-http read checks whether it redirects to https.
    expect(
      calls.every((u) => u.startsWith('https://slow-one.test') || u === 'http://slow-one.test/')
    ).toBe(true);
  });

  it('the problem card sits on the prospect record and pre-fills the demo form', async () => {
    const found = await staff((tx) => latestForProspect(tx, PROSPECT));
    expect(found?.businessName).toBe('Slow Kitchens');
    const withRank = await staff((tx) => cardWithRank(tx, found!.id));
    const pre = demoPrefill(withRank!.card)!;
    expect(pre).toMatchObject({
      name: 'Slow Kitchens',
      website: 'https://slow-one.test',
      metro: 'dfw',
      mainProblem: 'P8',
      systemName: 'Room Remodel Preview Site'
    });
    expect(toDemoCard(withRank!.card)?.skipReason).toBeNull();
  });

  it('a clean site has no provable problem: no card hand-off, not ranked', async () => {
    const row = await scan(lead('Good Remodel', 'good-one', { phoneLineType: 'mobile' }));
    expect(row.mainProblem).toBeNull();
    const withRank = await staff((tx) => cardWithRank(tx, row.id));
    expect(withRank!.card.headline).toBe('no provable problem yet');
    expect(demoPrefill(withRank!.card)).toBeNull();
  });

  it('refuses FL, OK and AM-1 Roofing before anything is stored or read', async () => {
    const before = calls.length;
    const rows = (await staff((tx) => listScans(tx))).length;
    for (const bad of [{ state: 'FL' }, { state: 'OK' }, { name: 'AM-1 Roofing' }])
      await expect(
        staff((tx) => createScan(tx, lead('Nope Remodel', 'slow-bad', bad)))
      ).rejects.toThrow();
    expect(calls.length).toBe(before);
    expect((await staff((tx) => listScans(tx))).length).toBe(rows);
    // The database backstop refuses them too.
    await expect(
      tdb.admin`insert into problem_scans (business_name, metro, state) values ('X', 'dfw', 'FL')`
    ).rejects.toThrow();
    await expect(
      tdb.admin`insert into problem_scans (business_name, metro) values ('AM-1 Roofing', 'dfw')`
    ).rejects.toThrow();
  });

  it('ranks a metro: top 5 and top 30, batches of 5, unprovable and gate failures unranked', async () => {
    for (let i = 0; i < 7; i++)
      await scan(lead(`Rank Co ${i}`, `slow-r${i}`, { reviewCount: 30 + i * 40 }));
    await scan(lead('Tiny Co', 'slow-tiny', { reviewCount: 5 })); // fails the fit gate (review_count < 15)
    const ranking = rankScans(await staff((tx) => listScans(tx)), 'dfw');
    expect(ranking.top5).toHaveLength(5);
    expect(ranking.top30.length).toBeGreaterThanOrEqual(8);
    expect(ranking.top30.map((r) => r.rank)).toEqual(ranking.top30.map((_, i) => i + 1));
    expect(ranking.top30.find((r) => r.rank === 6)?.batch).toBe(2);
    const tiny = ranking.unranked.find((r) => r.name === 'Tiny Co');
    expect(tiny).toMatchObject({ fitPassed: false, rank: null });
    expect(ranking.unranked.find((r) => r.name === 'Good Remodel')).toBeDefined();
    // Every ranked business has a Strong or Medium main problem.
    for (const r of ranking.top30) expect(r.mainProblem).toMatch(/^P\d+$/);
  });

  it('uses other same-metro scans as the competitor set', async () => {
    const row = await scan(lead('Few Reviews Kitchens', 'slow-few', { reviewCount: 16 }));
    const rev = (
      row.signals as Record<string, { data: { competitorCount: number; ratioToMedian?: number } }>
    ).reviews.data;
    expect(rev.competitorCount).toBeGreaterThanOrEqual(3);
    expect(rev.ratioToMedian).toBeLessThan(0.5);
    expect(row.findings).toMatchObject({ P5: { found: 'yes', strength: 'Strong' } });
  });
});

describe('problem scan isolation', () => {
  it('has no tenant_id and writes no tenant, user or client row', async () => {
    const cols =
      await tdb.admin`select column_name from information_schema.columns where table_name = 'problem_scans'`;
    expect(cols.map((c) => c.column_name)).not.toContain('tenant_id');
    const count = async () =>
      (
        await tdb.admin`select (select count(*) from tenants) as t, (select count(*) from users) as u, (select count(*) from contacts) as c`
      )[0];
    const before = await count();
    await scan(lead('Isolation Kitchens', 'slow-iso'));
    expect(await count()).toEqual(before);
  });
  it('row level security: a client tenant and a signed-out connection see no scans; no hard deletes', async () => {
    expect(
      await tdb.app.begin(
        async (sql) => (await sql`select count(*)::int as n from problem_scans`)[0].n
      )
    ).toBe(0);
    expect(
      await tdb.app.begin(async (sql) => {
        await sql`select set_config('app.tenant_id', '22222222-2222-4222-8222-222222222222', true), set_config('app.role', 'owner', true)`;
        return (await sql`select count(*)::int as n from problem_scans`)[0].n;
      })
    ).toBe(0);
    expect((await staff((tx) => listScans(tx))).length).toBeGreaterThan(0);
    await expect(
      tdb.app.begin(async (sql) => {
        await sql`select set_config('app.role','admin',true)`;
        await sql`delete from problem_scans`;
      })
    ).rejects.toThrow();
  });
});
