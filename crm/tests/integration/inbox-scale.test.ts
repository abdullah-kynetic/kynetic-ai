import { afterAll, beforeAll, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// P5 of docs/saas/studio-admin-hq: the inbox list reads one page, quickly, with 2,000 conversations
// among 10,000 contacts. Made up rows only.

let tdb: TestDatabase;
let db: Db;
const globalDb = globalThis as unknown as { __kyneticDb?: Db };

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
  globalDb.__kyneticDb = db;
  process.env.DATABASE_URL = tdb.urls.app;
  await tdb.admin`insert into contacts (tenant_id, first_name, primary_phone_e164)
    select ${IDS.tenantA}, 'Scale ' || n, '+1555' || lpad(n::text, 7, '0')
    from generate_series(1, 10000) n`;
  // Five texts in each of 2,000 conversations, the newest one unread.
  await tdb.admin`insert into messages
      (tenant_id, contact_id, channel, direction, actor_type, from_address, to_address, body, status, created_at)
    select c.tenant_id, c.id, 'sms', case when k % 2 = 1 then 'inbound' else 'outbound' end, 'system',
      'made-up', 'made-up', 'Synthetic text ' || k, 'received',
      now() - make_interval(mins => c.n::int * 10 - k)
    from (select id, tenant_id, row_number() over (order by id) as n
          from contacts where tenant_id = ${IDS.tenantA} and first_name like 'Scale %') c,
      generate_series(1, 5) k
    where c.n <= 2000`;
  await tdb.admin`analyze`;
}, 120_000);
afterAll(async () => {
  delete globalDb.__kyneticDb;
  await stopJobs();
  await tdb?.drop();
});

it('pages 2,000 conversations with p95 under 500 ms', async () => {
  const { listThreads, INBOX_PAGE_SIZE } = await import('@/server/inbox');
  const caller = { tenantId: IDS.tenantA, userId: IDS.ownerA, role: 'owner' as const };
  const times: number[] = [];
  let cursor: string | undefined;
  for (let run = 0; run < 20; run++) {
    const filter = (['all', 'unread', 'open'] as const)[run % 3]!;
    const start = performance.now();
    const page = await listThreads(caller, { filter, cursor });
    times.push(performance.now() - start);
    expect(page.rows).toHaveLength(INBOX_PAGE_SIZE);
    cursor = run % 3 === 2 ? (page.nextCursor ?? undefined) : cursor;
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.ceil(times.length * 0.95) - 1]!;
  console.info(`inbox list p95 ${Math.round(p95)} ms`);
  expect(p95).toBeLessThan(500);
});
