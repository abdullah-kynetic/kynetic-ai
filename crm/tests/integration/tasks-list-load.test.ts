// SA-09, target P5: the tasks page reads every open task and pages them on the server.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listView } from '@/components/tasks/list';
import { readTaskView } from '@/components/tasks/search-params';
import { createDb, type Db } from '@/server/db/client';
import { listMyTasks } from '@/server/tasks';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';

let tdb: TestDatabase;
let db: Db;

beforeAll(async () => {
  tdb = await createTestDatabase();
  await seedTwoTenants(tdb.admin);
  await tdb.admin`
    insert into tenant_modules (tenant_id, module_key, enabled, level)
    values (${IDS.tenantA}, 'crm', true, 'lite')`;
  await tdb.admin`
    insert into tasks (tenant_id, title, assignee_id, due_at, priority)
    select ${IDS.tenantA}::uuid, 'Follow up ' || g, ${IDS.ownerA}::uuid,
           case when g % 10 = 0 then null else now() + ((g - 500) || ' hours')::interval end,
           (array['low','normal','high'])[1 + g % 3]
    from generate_series(1, 1000) as g`;
  await tdb.admin`analyze tasks`;
  db = createDb(tdb.app);
});

afterAll(async () => {
  await tdb?.drop();
});

describe('SA-09 performance: 1,000 tasks, p95 under 500 ms', () => {
  it('reads and pages the list without handing the page more than one page', async () => {
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      const mine = await listMyTasks(ctx.ownerA(), { scope: 'mine' }, { db });
      const list = listView(mine, readTaskView({ page: String(1 + i), sort: 'title.asc' }));
      times.push(performance.now() - t0);
      expect(list.total).toBe(1000);
      expect(list.rows).toHaveLength(20);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.ceil(times.length * 0.95) - 1]!;
    console.log(`tasks list p95 ${Math.round(p95)} ms`);
    expect(p95).toBeLessThan(500);
  });
});
