import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { getRun, listRuns } from '@/server/runs-admin';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// O-1 staff screens: runs across tenants read through SECURITY DEFINER functions, staff only.

let tdb: TestDatabase;
let appDb: Db;
let failedId: string;
const corr = crypto.randomUUID();

beforeAll(async () => {
  tdb = await createTestDatabase({});
  await seedTwoTenants(tdb.admin);
  appDb = createDb(tdb.app);
  const [ok] =
    await tdb.admin`insert into runs (tenant_id, kind, source, status, correlation_id, ended_at)
    values (${IDS.tenantA}, 'webhook.twilio.inbound', 'webhook', 'ok', ${corr}, now()) returning id`;
  const [bad] =
    await tdb.admin`insert into runs (tenant_id, kind, source, status, correlation_id, error, ended_at, parent_run_id)
    values (${IDS.tenantB}, 'messaging.send', 'user', 'failed', ${corr}, 'Provider said no', now(), ${ok!.id}) returning id`;
  failedId = bad!.id;
  await tdb.admin`insert into run_steps (run_id, tenant_id, seq, name, status, input)
    values (${failedId}, ${IDS.tenantB}, 1, 'gate', 'failed', ${tdb.admin.json({ rule: 'quiet_hours' })})`;
  await tdb.admin`insert into run_links (run_id, tenant_id, entity_type, entity_id, relation)
    values (${failedId}, ${IDS.tenantB}, 'contact', ${IDS.ownerB}, 'caused')`;
});
afterAll(async () => {
  await tdb?.drop();
});

describe('O-1 staff runs screens', () => {
  it('SPEC-O1-UI-1 staff list runs across tenants, filter by status and correlation id', async () => {
    const all = await listRuns(
      { userId: IDS.admin, role: 'admin' },
      { search: corr },
      { db: appDb }
    );
    expect(all.rows.map((r) => r.tenantId).sort()).toEqual([IDS.tenantA, IDS.tenantB].sort());
    const failed = await listRuns(
      { userId: IDS.admin, role: 'admin' },
      { status: 'failed', kind: 'messaging.send' },
      { db: appDb }
    );
    expect(failed.rows).toHaveLength(1);
    expect(failed.rows[0]).toMatchObject({
      error: 'Provider said no',
      kind: 'messaging.send'
    });
    const byCorr = await listRuns({ userId: IDS.va, role: 'va' }, { search: corr }, { db: appDb });
    expect(byCorr.rows).toHaveLength(2);
  });

  it('SPEC-O1-UI-2 run detail returns steps, links, parent and same-event runs', async () => {
    const d = await getRun({ userId: IDS.admin, role: 'admin' }, failedId, {
      db: appDb
    });
    expect(d?.steps[0]).toMatchObject({
      name: 'gate',
      input: { rule: 'quiet_hours' },
      payloadDropped: false
    });
    expect(d?.links[0]).toMatchObject({
      entityType: 'contact',
      relation: 'caused'
    });
    expect(d?.siblings).toHaveLength(1);
  });

  it('SPEC-O1-UI-3 unknown run is null, and the function refuses non-staff roles', async () => {
    expect(
      await getRun({ userId: IDS.admin, role: 'admin' }, crypto.randomUUID(), {
        db: appDb
      })
    ).toBeNull();
    await expect(
      listRuns({ userId: IDS.ownerA, role: 'owner' as never }, {}, { db: appDb })
    ).rejects.toThrow();
  });
});
