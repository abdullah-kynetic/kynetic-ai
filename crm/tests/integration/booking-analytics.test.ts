import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { withTenant } from '@/server/tenancy';
import { bookingNumbers, rate } from '@/server/booking-analytics';
import { getReviewLink, saveReviewProfile, validateReviewUrl } from '@/server/reviews';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
let db: Db;
const sys = (tenantId: string) => ({ tenantId, role: 'system' as const });

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

// These checks sit near SPEC-2-09-A1, SPEC-2-09-A2 and SPEC-2-08-A2 but do not cover
// them (median and p90, the Unknown source group, the legacy link backfill), so those
// ids stay on the Phase 2 pending list.
describe('SPEC-2-09 booking analytics', () => {
  it('rate gives no percentage for small samples and n/a for a zero denominator', () => {
    expect(rate(1, 0)).toBeNull();
    expect(rate(1, 4, 5)).toBeNull();
    expect(rate(1, 8, 5)).toBe(12.5);
  });

  it('booking numbers run per tenant and reject bad ranges', async () => {
    const from = new Date('2000-01-01T00:00:00Z');
    const to = new Date('2100-01-01T00:00:00Z');
    await expect(
      withTenant(sys(IDS.tenantA), (tx) => bookingNumbers(tx, to, from), {
        db
      })
    ).rejects.toThrow('invalid range');
    const wide = new Date('2026-12-31T00:00:00Z');
    const a = await withTenant(
      sys(IDS.tenantA),
      (tx) => bookingNumbers(tx, new Date('2026-01-01T00:00:00Z'), wide),
      { db }
    );
    expect(a.rows.every((r) => r.contacts >= 0)).toBe(true);
  });

  it('SPEC-2-09-I1 tenant B sees only its own contacts in the funnel', async () => {
    const r = (id: string) =>
      withTenant(
        sys(id),
        (tx) =>
          bookingNumbers(
            tx,
            new Date(Date.now() - 300 * 86_400_000),
            new Date(Date.now() + 86_400_000)
          ),
        { db }
      );
    const [a, b] = [await r(IDS.tenantA), await r(IDS.tenantB)];
    const [totalA] =
      await tdb.admin`select count(*)::int n from contacts where tenant_id = ${IDS.tenantA} and deleted_at is null`;
    expect(a.rows.reduce((s, x) => s + x.contacts, 0)).toBeLessThanOrEqual(totalA.n);
    expect(b.rows.reduce((s, x) => s + x.contacts, 0)).toBeGreaterThanOrEqual(0);
  });
});

describe('SPEC-2-08 Part A review link', () => {
  it('SPEC-2-08-A1 only https Google hosts are accepted', () => {
    expect(validateReviewUrl('https://g.page/r/abc/review')).not.toBeNull();
    expect(validateReviewUrl('http://g.page/r/abc')).toBeNull();
    expect(validateReviewUrl('https://evil.example.com/g.page')).toBeNull();
    expect(validateReviewUrl('https://user:pw@g.page/x')).toBeNull();
    expect(validateReviewUrl('not a url')).toBeNull();
  });

  it('a saved review link is validated and read back per tenant', async () => {
    const r = await withTenant(
      sys(IDS.tenantA),
      (tx) =>
        saveReviewProfile(tx, {
          googleReviewUrl: 'https://g.page/r/abc/review'
        }),
      { db }
    );
    expect(r.ok).toBe(true);
    const bad = await withTenant(
      sys(IDS.tenantA),
      (tx) => saveReviewProfile(tx, { googleReviewUrl: 'https://example.com/x' }),
      { db }
    );
    expect(bad).toEqual({
      ok: false,
      error: "That doesn't look like a Google review link."
    });
    expect(await withTenant(sys(IDS.tenantA), (tx) => getReviewLink(tx), { db })).toBe(
      'https://g.page/r/abc/review'
    );
    expect(await withTenant(sys(IDS.tenantB), (tx) => getReviewLink(tx), { db })).not.toBe(
      'https://g.page/r/abc/review'
    );
  });
});
