import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claimTerritory } from '@/server/territory';
import { moveClientLifecycle } from '@/server/admin';
import { createDb } from '@/server/db/client';
import type { Db } from '@/server/db/client';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';

let t: TestDatabase;
let db: Db;
const admin = { userId: IDS.admin, role: 'admin' as const };
const CENTER = { lat: 33, lng: -97 };

beforeAll(async () => {
  t = await createTestDatabase({ jobs: false });
  await seedTwoTenants(t.admin);
  db = createDb(t.app);
});
afterAll(async () => {
  await t?.drop();
});

const claim = (tenantId: string) =>
  claimTerritory(admin, { tenantId, niche: 'remodeling', ...CENTER, label: 'Test area' }, { db });

describe('SPEC-T-01 territory released when a client is cancelled through the stage move', () => {
  it('SPEC-T-01-A6 moveClientLifecycle to churned releases the territory and reopens the area', async () => {
    expect((await claim(IDS.tenantA)).outcome).toBe('claimed');
    expect((await claim(IDS.tenantB)).outcome).toBe('conflict');
    await moveClientLifecycle(admin, IDS.tenantA, 'churned', { db });
    const rows =
      await t.admin`select status, release_reason from territories where tenant_id = ${IDS.tenantA} and release_reason <> 'fixture'`;
    expect(rows[0]).toMatchObject({ status: 'released', release_reason: 'client_churned' });
    expect((await claim(IDS.tenantB)).outcome).toBe('claimed');
  });
});
