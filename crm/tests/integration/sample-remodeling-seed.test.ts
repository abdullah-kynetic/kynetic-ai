import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  guardedSeed,
  removeSampleRemodeling,
  seedSampleRemodeling
} from '@/server/demo/sample-remodeling-seed';
import { SAMPLE_BATCH, SAMPLE_BEFORE_SLUG, SAMPLE_SLUG } from '@/server/demo/sample-remodeling';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
const now = new Date('2026-12-23T18:00:00.000Z');

const TABLES = [
  'contacts',
  'deals',
  'deal_contacts',
  'calls',
  'messages',
  'tasks',
  'appointments',
  'consents',
  'activities',
  'automations',
  'automation_steps',
  'automation_runs',
  'review_requests'
] as const;

async function counts(tenantId: string) {
  const out: Record<string, number> = {};
  for (const t of TABLES)
    out[t] = Number(
      (
        await tdb.admin.unsafe(`select count(*)::int n from ${t} where tenant_id = $1`, [tenantId])
      )[0]!.n
    );
  out.ledger = Number(
    (
      await tdb.admin`select count(*)::int n from demo_seed_records
        where tenant_id = ${tenantId} and seed_batch = ${SAMPLE_BATCH}`
    )[0]!.n
  );
  return out;
}
const tenantId = async (slug: string) =>
  (await tdb.admin`select id from tenants where slug = ${slug}`)[0]?.id as string | undefined;

beforeAll(async () => {
  tdb = await createTestDatabase();
  await seedTwoTenants(tdb.admin);
});
afterAll(async () => tdb?.drop());

describe('SPEC-DEMO-A3 seed and remove', () => {
  let afterId: string;
  let afterCounts: Record<string, number>;
  let other: Record<string, number>;

  it('SPEC-DEMO-A3 is a dry run by default and writes nothing', async () => {
    const plan = await seedSampleRemodeling(tdb.admin, { now });
    expect(plan.status).toBe('planned');
    expect(plan.rows).toBeGreaterThan(1500);
    expect(await tenantId(SAMPLE_SLUG)).toBeUndefined();
  });

  it('SPEC-DEMO-A3 seeds the tenant with the spec counts', async () => {
    other = await counts(IDS.tenantA);
    const res = await seedSampleRemodeling(tdb.admin, { now, apply: true });
    expect(res.status).toBe('seeded');
    afterId = (await tenantId(SAMPLE_SLUG))!;
    afterCounts = await counts(afterId);
    expect(afterCounts.contacts).toBeGreaterThan(850);
    expect(afterCounts.calls).toBe(40);
    expect(afterCounts.review_requests).toBe(18);
    expect(afterCounts.automation_runs).toBe(6);
    // 24 lead drafts + 9 missed-call drafts.
    expect(afterCounts.messages).toBe(33);
    expect(afterCounts.tasks).toBe(12);
    expect(afterCounts.automations).toBe(4);
    expect(afterCounts.ledger).toBeGreaterThan(1500);
    const [t] = await tdb.admin`select name, plan, status from tenants where id = ${afterId}`;
    expect(t).toMatchObject({ name: 'Sample Remodeling Co.', status: 'active' });
    const [{ n }] = await tdb.admin`select count(*)::int n from deals where tenant_id = ${afterId}`;
    expect(Number(n)).toBe(24 - 1 + 14 + 18);
  });

  it('SPEC-DEMO-A3 reseeding is idempotent and adds no duplicates', async () => {
    const again = await seedSampleRemodeling(tdb.admin, { now, apply: true });
    expect(again.status).toBe('already_seeded');
    expect(await counts(afterId)).toEqual(afterCounts);
  });

  it('SPEC-DEMO-A5 every seeded contact is fake in the database too', async () => {
    const rows = await tdb.admin`select first_name, last_name, primary_phone_e164 p, primary_email e
      from contacts where tenant_id = ${afterId}`;
    for (const r of rows) {
      expect(r.last_name).toMatch(/^[A-Z]\.$/);
      if (r.p) expect(r.p).toMatch(/^\+1[2-9]\d\d5550\d{3}$/);
      expect(r.e).toMatch(/@example\.com$/);
    }
    const phones = rows.map((r) => r.p).filter(Boolean) as string[];
    for (const p of phones) {
      const n = Number(p.slice(-3));
      expect(n).toBeLessThan(200);
    }
  });

  it('SPEC-DEMO-A7 every drafted message is queued with no provider id', async () => {
    const msgs = await tdb.admin`select status, provider, provider_message_id, sent_at
      from messages where tenant_id = ${afterId}`;
    for (const m of msgs) {
      expect(m.status).toBe('queued');
      expect(m.provider_message_id).toBeNull();
      expect(m.sent_at).toBeNull();
    }
    const rr =
      await tdb.admin`select status, sent_at from review_requests where tenant_id = ${afterId}`;
    for (const r of rr) {
      expect(r.status).toBe('queued');
      expect(r.sent_at).toBeNull();
    }
  });

  it('SPEC-DEMO-A3 the before tenant has the same history but no drafts, runs or review requests', async () => {
    const res = await seedSampleRemodeling(tdb.admin, { now, apply: true, variant: 'before' });
    expect(res.status).toBe('seeded');
    const id = (await tenantId(SAMPLE_BEFORE_SLUG))!;
    const c = await counts(id);
    expect(c.calls).toBe(40);
    expect(c.messages).toBe(0);
    expect(c.automation_runs).toBe(0);
    expect(c.review_requests).toBe(0);
    const [{ n }] = await tdb.admin`select count(*)::int n from automations
      where tenant_id = ${id} and enabled`;
    expect(Number(n)).toBe(0);
    const [{ m }] = await tdb.admin`select count(*)::int m from automations
      where tenant_id = ${afterId} and enabled`;
    expect(Number(m)).toBeGreaterThanOrEqual(3);
  });

  it('SPEC-DEMO-A3 removing one tenant leaves zero tagged rows there and touches nothing else', async () => {
    const beforeId = (await tenantId(SAMPLE_BEFORE_SLUG))!;
    const beforeCounts = await counts(beforeId);
    const dry = await removeSampleRemodeling(tdb.admin, { slug: SAMPLE_SLUG });
    expect(dry.status).toBe('planned');
    expect(await counts(afterId)).toEqual(afterCounts);
    const res = await removeSampleRemodeling(tdb.admin, { slug: SAMPLE_SLUG, apply: true });
    expect(res.status).toBe('removed');
    const left = await counts(afterId);
    for (const [k, v] of Object.entries(left)) expect(v, k).toBe(0);
    const [{ n }] = await tdb.admin`select count(*)::int n from contacts
      where imported_source = ${SAMPLE_BATCH} and tenant_id = ${afterId}`;
    expect(Number(n)).toBe(0);
    expect(await counts(beforeId)).toEqual(beforeCounts);
    expect(await counts(IDS.tenantA)).toEqual(other);
    expect(
      (await removeSampleRemodeling(tdb.admin, { slug: SAMPLE_SLUG, apply: true })).status
    ).toBe('not_seeded');
  });

  it('SPEC-DEMO-A3 seeding again after a remove gives the same rows', async () => {
    const res = await seedSampleRemodeling(tdb.admin, { now, apply: true });
    expect(res.status).toBe('seeded');
    expect(await counts(afterId)).toEqual(afterCounts);
  });
});

describe('SPEC-DEMO-A2 the guarded entry point', () => {
  const stub = { PROVIDER_MODE: 'stub' };
  it('SPEC-DEMO-A2 refuses a production URL before opening any connection', async () => {
    await expect(
      guardedSeed({ ...stub, DATABASE_URL_SEED: 'postgres://u:p@portal.kyneticai.com/portal' }, {})
    ).rejects.toThrow(/refus/i);
  });
  it('SPEC-DEMO-A2 refuses when the seed URL is missing or sending is on', async () => {
    await expect(guardedSeed(stub, {})).rejects.toThrow(/DATABASE_URL_SEED/);
    await expect(
      guardedSeed({ PROVIDER_MODE: 'live', DATABASE_URL_SEED: 'postgres://u:p@localhost/x' }, {})
    ).rejects.toThrow(/PROVIDER_MODE=stub/);
  });
});
