import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../../helpers/db';

let tdb: TestDatabase;
beforeAll(async () => {
  tdb = await createTestDatabase();
});
afterAll(async () => {
  await tdb?.drop();
});

/** Tables with a tenant_id column that lack row level security, or do not force it. */
async function tablesWithoutRls(sql: TestDatabase['admin']): Promise<string[]> {
  const rows = await sql`
    select c.relname as name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
    where n.nspname = 'public' and c.relkind = 'r'
      and not (c.relrowsecurity and c.relforcerowsecurity)
    order by 1`;
  return rows.map((r) => r.name as string);
}

describe('missing-RLS guard (P0-03)', () => {
  it('passes on the migrated schema', async () => {
    expect(await tablesWithoutRls(tdb.admin)).toEqual([]);
  });
  it('fails on a planted tenant table with no RLS', async () => {
    await tdb.admin`create table guard_plant (id int, tenant_id uuid)`;
    try {
      expect(await tablesWithoutRls(tdb.admin)).toEqual(['guard_plant']);
    } finally {
      await tdb.admin`drop table guard_plant`;
    }
  });
});
