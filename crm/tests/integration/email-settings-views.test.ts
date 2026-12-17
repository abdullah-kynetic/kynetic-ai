import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { getDeliverability, listSendingDomains } from '@/server/email';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// Settings > Email sending reads (SPEC-6-01 section 10, SPEC-6-06 getDeliverability): each business
// sees only its own domains and rates.

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
const owner = (tenantId: string) => ({ tenantId, role: 'owner' as const, userId: IDS.ownerA });

beforeAll(async () => {
  db = await createTestDatabase();
  await seedTwoTenants(db.admin);
  appDb = createDb(db.app);
});
afterAll(async () => {
  await db?.drop();
});

describe('email sending settings reads', () => {
  it('lists only the business own domains, with the default sender and readable records', async () => {
    await db.admin`update email_sending_domains set records = ${db.admin.json([
      { type: 'TXT', name: 'send.news-a.example.test', value: 'v=spf1 ~all', status: 'pending' },
      { junk: true }
    ])}, status = 'pending' where tenant_id = ${IDS.tenantA} and stream = 'marketing'`;
    const rows = await listSendingDomains(owner(IDS.tenantA), { db: appDb });
    expect(rows.map((r) => r.stream).sort()).toEqual(['marketing', 'system']);
    expect(rows.every((r) => r.domain.endsWith('.example.test'))).toBe(true);
    const mkt = rows.find((r) => r.stream === 'marketing')!;
    expect(mkt.status).toBe('pending');
    expect(mkt.records).toEqual([
      { type: 'TXT', name: 'send.news-a.example.test', value: 'v=spf1 ~all', status: 'pending' }
    ]);
    expect(mkt.sender).toMatchObject({ fromName: 'Seed marketing', localPart: 'news' });
    const b = await listSendingDomains(owner(IDS.tenantB), { db: appDb });
    expect(b.map((r) => r.id).some((id) => rows.some((a) => a.id === id))).toBe(false);
  });

  it('reports the marketing rates over the last seven days and whether there are enough sends', async () => {
    const now = new Date('2026-12-17T12:00:00Z');
    await db.admin`insert into email_stream_stats (tenant_id, stream, day, sent, hard_bounced, complained) values
      (${IDS.tenantA}, 'marketing', '2026-12-16', 300, 9, 1),
      (${IDS.tenantA}, 'marketing', '2026-12-01', 5000, 500, 50),
      (${IDS.tenantB}, 'marketing', '2026-12-16', 10, 0, 0)`;
    await db.admin`insert into email_stream_state (tenant_id, stream, state, reason) values (${IDS.tenantA}, 'marketing', 'warning', 'hard_bounce_rate')`;
    const a = await getDeliverability(owner(IDS.tenantA), 'marketing', { db: appDb, now });
    expect(a).toMatchObject({
      state: 'warning',
      sent: 300,
      hardBounced: 9,
      complained: 1,
      enough: true
    });
    expect(a.hardRate).toBeCloseTo(0.03);
    const b = await getDeliverability(owner(IDS.tenantB), 'marketing', { db: appDb, now });
    expect(b).toMatchObject({ state: 'ok', sent: 10, enough: false });
  });
});
