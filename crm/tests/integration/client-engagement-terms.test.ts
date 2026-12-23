import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
  await seedTwoTenants(db.admin);
});
afterAll(async () => {
  await db?.drop();
});

describe('S1-14 client_engagement_terms', () => {
  it('S1-14-A13 the app role cannot read or write the table directly', async () => {
    await expect(db.app`select 1 from client_engagement_terms`).rejects.toThrow();
    await expect(
      db.app`insert into client_engagement_terms (tenant_id) values (${IDS.tenantA})`
    ).rejects.toThrow();
  });
  it('S1-14-A14 term months and monthly fee reject out-of-range values', async () => {
    await expect(
      db.admin`insert into client_engagement_terms (tenant_id, term_months) values (${IDS.tenantA}, 0)`
    ).rejects.toThrow();
    await expect(
      db.admin`insert into client_engagement_terms (tenant_id, monthly_cents) values (${IDS.tenantA}, -1)`
    ).rejects.toThrow();
  });
  it('S1-14-A15 the setter is refused without an admin session', async () => {
    await expect(
      db.app`select admin_client_terms_set(${IDS.tenantA}, null, null, null, null, null)`
    ).rejects.toThrow();
  });
});
