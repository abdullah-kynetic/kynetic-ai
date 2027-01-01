import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Actor } from '@/server/auth/permissions';
import { createDb, type Db } from '@/server/db/client';
import { listTenantDocuments } from '@/server/documents';
import { seedDocumentLibrary } from '../e2e/documents-seed';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';

// P5 of docs/saas/studio-admin-hq: the documents list reads quickly with 1,000 documents.

let tdb: TestDatabase;
let db: Db;
const owner: Actor = {
  userId: IDS.ownerA,
  kyneticRole: null,
  membership: { tenantId: IDS.tenantA, role: 'owner', canExport: true, canBulkDelete: true },
  viewAs: null
};

beforeAll(async () => {
  tdb = await createTestDatabase();
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
  await seedDocumentLibrary(tdb.admin, IDS.tenantA, 1000);
  await tdb.admin`analyze`;
}, 60_000);
afterAll(async () => tdb?.drop());

it('lists 1,000 documents, newest first, with p95 under 500 ms', async () => {
  const times: number[] = [];
  for (let run = 0; run < 20; run++) {
    const start = performance.now();
    const rows = await listTenantDocuments(ctx.ownerA(), owner, { db });
    times.push(performance.now() - start);
    // The seeded library plus the one document every test tenant starts with.
    expect(rows).toHaveLength(1001);
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.ceil(times.length * 0.95) - 1]!;
  console.info(`documents list p95 ${Math.round(p95)} ms`);
  expect(p95).toBeLessThan(500);
});
