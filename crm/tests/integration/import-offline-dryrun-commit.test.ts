import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeStorage } from '@/server/adapters/storage/fake';
import { setStorage } from '@/server/adapters/storage';
import type { Actor } from '@/server/auth/permissions';
import { createDb, type Db } from '@/server/db/client';
import {
  commitContactBatch,
  commitImportBatch,
  createImportBatch,
  dryRunContactBatch,
  dryRunImportBatch,
  listImportBatches,
  undoImportBatch
} from '@/server/imports';
import type { TenantContextInput } from '@/server/tenancy';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { blockNetwork } from '../helpers/no-network';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';

// KOS-173: offline tests for contact import dry runs and commits (separate from the consent guard
// tests of KOS-120). Synthetic CSVs, a fake file store, a local throwaway Postgres, no network.

let tdb: TestDatabase;
let db: Db;
let net: ReturnType<typeof blockNetwork>;
const storage = new FakeStorage();

const member = (userId: string, tenantId: string, role: 'owner' | 'staff'): Actor => ({
  userId,
  kyneticRole: null,
  membership: { tenantId, role, canExport: false, canBulkDelete: false },
  viewAs: null
});
const ownerA = member(IDS.ownerA, IDS.tenantA, 'owner');
const staffA = member(IDS.staffA, IDS.tenantA, 'staff');
const ownerB = member(IDS.ownerB, IDS.tenantB, 'owner');
const admin: Actor = {
  userId: IDS.admin,
  kyneticRole: 'admin',
  membership: null,
  viewAs: null
};
const va: Actor = {
  userId: IDS.va,
  kyneticRole: 'va',
  membership: null,
  viewAs: null
};
const nobody: Actor = {
  userId: IDS.va,
  kyneticRole: null,
  membership: null,
  viewAs: null
};

beforeAll(async () => {
  net = blockNetwork();
  tdb = await createTestDatabase();
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
  setStorage(storage);
});
afterAll(async () => {
  setStorage(undefined);
  await tdb?.drop();
  expect(net.calls).toEqual([]);
  net.restore();
});

const enc = (t: string) => new TextEncoder().encode(t);
const mapping = {
  firstName: 'first',
  lastName: 'last',
  phone: 'phone',
  email: 'email'
};
const intake = (over: Record<string, unknown> = {}) => ({
  fileName: 'synthetic.csv',
  fileType: 'csv' as const,
  entity: 'contact' as const,
  importedSource: 'offline_test',
  mapping: {},
  duplicateRule: 'skip' as const,
  ...over
});
async function upload(
  c: TenantContextInput,
  actor: Actor,
  csv: string,
  over: Record<string, unknown> = {}
) {
  const file = enc(csv);
  return createImportBatch(c, actor, intake(over), file, { db });
}
const countContacts = async (tenantId: string) =>
  (await tdb.admin`select count(*)::int as n from contacts where tenant_id = ${tenantId}`)[0]!
    .n as number;
const countBatchContacts = async (batchId: string) =>
  (
    await tdb.admin`select count(*)::int as n from contacts where import_batch_id = ${batchId} and deleted_at is null`
  )[0]!.n as number;
const statusOf = async (batchId: string) =>
  (await tdb.admin`select status from import_batches where id = ${batchId}`)[0]!.status;

describe('dry run (dry-run.ts)', () => {
  it('reports one valid and one invalid row and writes no contacts', async () => {
    const batch = await upload(
      ctx.ownerA(),
      ownerA,
      'first,last,phone,email\nValid,Person,415-555-0801,valid@example.test\nBad,Row,not-a-phone,\n'
    );
    const before = await countContacts(IDS.tenantA);
    const report = await dryRunContactBatch(ctx.ownerA(), ownerA, batch.id, mapping, { db });
    expect(report).toMatchObject({ total: 2, ok: 1, failed: 1, duplicates: 0 });
    expect(report.issues).toEqual([expect.objectContaining({ row: 3 })]);
    expect(await countContacts(IDS.tenantA)).toBe(before);
    expect(await countBatchContacts(batch.id)).toBe(0);
    expect(await statusOf(batch.id)).toBe('dry_run_failed');
    const [row] =
      await tdb.admin`select rows_total, rows_ok, rows_failed from import_batches where id = ${batch.id}`;
    expect(row).toMatchObject({ rows_total: 2, rows_ok: 1, rows_failed: 1 });
  });

  it('marks a clean file dry_run_ok, and can be repeated without writing contacts', async () => {
    const batch = await upload(ctx.ownerA(), ownerA, 'first,phone\nClean,415-555-0802\n');
    const before = await countContacts(IDS.tenantA);
    const map = { firstName: 'first', phone: 'phone' };
    const one = await dryRunContactBatch(ctx.ownerA(), ownerA, batch.id, map, {
      db
    });
    const two = await dryRunContactBatch(ctx.ownerA(), ownerA, batch.id, map, {
      db
    });
    expect(two).toEqual(one);
    expect(await statusOf(batch.id)).toBe('dry_run_ok');
    expect(await countContacts(IDS.tenantA)).toBe(before);
  });

  it('rejects a mapping with an unknown column and one with unknown keys', async () => {
    const batch = await upload(ctx.ownerA(), ownerA, 'first,phone\nX,415-555-0803\n');
    await expect(
      dryRunContactBatch(ctx.ownerA(), ownerA, batch.id, { phone: 'missing' }, { db })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      dryRunContactBatch(ctx.ownerA(), ownerA, batch.id, { phone: 'phone', hack: 'x' }, { db })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      dryRunContactBatch(ctx.ownerA(), ownerA, 'not-a-uuid', mapping, { db })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('refuses a changed file (hash mismatch) and a missing batch', async () => {
    const batch = await upload(ctx.ownerA(), ownerA, 'first,phone\nTamper,415-555-0804\n');
    const [{ file_key }] =
      await tdb.admin`select file_key from import_batches where id = ${batch.id}`;
    await storage.put(file_key as string, enc('first,phone\nEvil,415-555-0899\n'), {
      contentType: 'text/csv'
    });
    await expect(
      dryRunContactBatch(ctx.ownerA(), ownerA, batch.id, { phone: 'phone' }, { db })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      dryRunContactBatch(
        ctx.ownerA(),
        ownerA,
        '99999999-9999-4999-8999-999999999999',
        { phone: 'phone' },
        { db }
      )
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('commit (commit.ts)', () => {
  it('needs a dry run first', async () => {
    const batch = await upload(ctx.ownerA(), ownerA, 'first,phone\nEarly,415-555-0811\n');
    const before = await countContacts(IDS.tenantA);
    await expect(commitContactBatch(ctx.ownerA(), ownerA, batch.id, { db })).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    expect(await countContacts(IDS.tenantA)).toBe(before);
  });

  it('imports the valid row, skips the invalid one, and a repeated commit is refused', async () => {
    const batch = await upload(
      ctx.ownerA(),
      ownerA,
      'first,last,phone,email\nOnce,Only,415-555-0821,once@example.test\nBad,Row,nope,\n'
    );
    await dryRunContactBatch(ctx.ownerA(), ownerA, batch.id, mapping, { db });
    const result = await commitContactBatch(ctx.ownerA(), ownerA, batch.id, {
      db
    });
    expect(result).toMatchObject({
      imported: 1,
      failed: 1,
      skipped: 0,
      filled: 0
    });
    expect(await statusOf(batch.id)).toBe('done');
    const after = await countContacts(IDS.tenantA);
    // Repeated commits: refused, and nothing is written the second or third time.
    for (let i = 0; i < 2; i++)
      await expect(
        commitContactBatch(ctx.ownerA(), ownerA, batch.id, { db })
      ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await countContacts(IDS.tenantA)).toBe(after);
    expect(await countBatchContacts(batch.id)).toBe(1);
    // A dry run on a committed batch is refused too.
    await expect(
      dryRunContactBatch(ctx.ownerA(), ownerA, batch.id, mapping, { db })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('does not import the same contact twice when two batches carry it', async () => {
    const csv = 'first,phone,email\nTwice,415-555-0831,twice@example.test\n';
    const map = { firstName: 'first', phone: 'phone', email: 'email' };
    const first = await upload(ctx.ownerA(), ownerA, csv);
    await dryRunContactBatch(ctx.ownerA(), ownerA, first.id, map, { db });
    expect(await commitContactBatch(ctx.ownerA(), ownerA, first.id, { db })).toMatchObject({
      imported: 1
    });
    const second = await upload(ctx.ownerA(), ownerA, csv);
    const report = await dryRunContactBatch(ctx.ownerA(), ownerA, second.id, map, { db });
    expect(report).toMatchObject({ ok: 0, duplicates: 1 });
    expect(await commitContactBatch(ctx.ownerA(), ownerA, second.id, { db })).toMatchObject({
      imported: 0,
      skipped: 1
    });
    const n = (
      await tdb.admin`select count(*)::int as n from contacts where tenant_id = ${IDS.tenantA} and primary_email = 'twice@example.test'`
    )[0]!.n;
    expect(n).toBe(1);
  });

  it('collapses duplicates inside one file (phone, email case, external id)', async () => {
    const batch = await upload(
      ctx.ownerA(),
      ownerA,
      [
        'first,phone,email,xid',
        'Dup,415-555-0841,dup@example.test,ext-1',
        'Dup,(415) 555-0841,,ext-2',
        'Dup,,DUP@example.test,ext-3',
        'Other,415-555-0842,,ext-1'
      ].join('\n')
    );
    const map = {
      firstName: 'first',
      phone: 'phone',
      email: 'email',
      externalId: 'xid'
    };
    const report = await dryRunContactBatch(ctx.ownerA(), ownerA, batch.id, map, { db });
    expect(report).toMatchObject({ total: 4, ok: 2, duplicates: 2, failed: 0 });
    const result = await commitContactBatch(ctx.ownerA(), ownerA, batch.id, {
      db
    });
    expect(result).toMatchObject({ imported: 1, skipped: 3 });
    expect(await countBatchContacts(batch.id)).toBe(1);
  });

  it('fill_empty rule fills blank fields on a matching contact and undo restores them', async () => {
    const [existing] =
      await tdb.admin`insert into contacts (tenant_id, first_name, phones, emails, tags)
      values (${IDS.tenantA}, '', ${['+14155550851']}, ${[]}, ${[]}) returning id`;
    const batch = await upload(
      ctx.ownerA(),
      ownerA,
      'first,last,phone,email\nFilled,Name,415-555-0851,filled@example.test\n',
      { duplicateRule: 'fill_empty' }
    );
    await dryRunContactBatch(ctx.ownerA(), ownerA, batch.id, mapping, { db });
    expect(await commitContactBatch(ctx.ownerA(), ownerA, batch.id, { db })).toMatchObject({
      imported: 0,
      skipped: 1,
      filled: 1
    });
    const [row] =
      await tdb.admin`select first_name, last_name, emails from contacts where id = ${existing!.id}`;
    expect(row).toMatchObject({ first_name: 'Filled', last_name: 'Name' });
    expect(row!.emails).toEqual(['filled@example.test']);
    await undoImportBatch(ctx.ownerA(), ownerA, batch.id, { db });
    const [back] =
      await tdb.admin`select first_name, emails from contacts where id = ${existing!.id}`;
    expect(back).toMatchObject({ first_name: '' });
    expect(back!.emails).toEqual([]);
  });

  it('refuses to commit when the stored file was changed after the dry run', async () => {
    const batch = await upload(ctx.ownerA(), ownerA, 'first,phone\nSwap,415-555-0861\n');
    await dryRunContactBatch(
      ctx.ownerA(),
      ownerA,
      batch.id,
      { firstName: 'first', phone: 'phone' },
      { db }
    );
    const [{ file_key }] =
      await tdb.admin`select file_key from import_batches where id = ${batch.id}`;
    await storage.put(
      file_key as string,
      enc('first,phone\nSwap,415-555-0861\nExtra,415-555-0862\n'),
      { contentType: 'text/csv' }
    );
    const before = await countContacts(IDS.tenantA);
    await expect(commitContactBatch(ctx.ownerA(), ownerA, batch.id, { db })).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    expect(await countContacts(IDS.tenantA)).toBe(before);
  });

  it('dispatches contact batches through the workflow entry points', async () => {
    const batch = await upload(ctx.ownerA(), ownerA, 'first,phone\nFlow,415-555-0871\n');
    await dryRunImportBatch(
      ctx.ownerA(),
      ownerA,
      batch.id,
      { firstName: 'first', phone: 'phone' },
      { db }
    );
    expect(await commitImportBatch(ctx.ownerA(), ownerA, batch.id, { db })).toMatchObject({
      imported: 1
    });
  });
});

describe('unauthorized synthetic callers (access.ts through dry run, commit, undo, list)', () => {
  it('refuses staff, a VA, a no-role caller and another tenant owner, and writes nothing', async () => {
    const batch = await upload(ctx.ownerA(), ownerA, 'first,phone\nGuarded,415-555-0881\n');
    await dryRunContactBatch(
      ctx.ownerA(),
      ownerA,
      batch.id,
      { firstName: 'first', phone: 'phone' },
      { db }
    );
    const before = await countContacts(IDS.tenantA);
    const callers: [string, TenantContextInput, Actor][] = [
      ['staff', ctx.staffA(), staffA],
      ['va', ctx.ownerA(), va],
      ['nobody', ctx.ownerA(), nobody],
      ['owner of tenant B naming tenant A', ctx.ownerA(), ownerB]
    ];
    for (const [, c, actor] of callers) {
      await expect(
        dryRunContactBatch(c, actor, batch.id, { phone: 'phone' }, { db })
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(commitContactBatch(c, actor, batch.id, { db })).rejects.toMatchObject({
        code: 'FORBIDDEN'
      });
      await expect(undoImportBatch(c, actor, batch.id, { db })).rejects.toMatchObject({
        code: 'FORBIDDEN'
      });
      await expect(listImportBatches(c, actor, { db })).rejects.toMatchObject({
        code: 'FORBIDDEN'
      });
      await expect(upload(c, actor, 'phone\n4155550882\n')).rejects.toMatchObject({
        code: 'FORBIDDEN'
      });
    }
    expect(await countContacts(IDS.tenantA)).toBe(before);
    expect(await statusOf(batch.id)).toBe('dry_run_ok');
  });

  it('lets a Kynetic admin run the same flow for a tenant', async () => {
    const admCtx = {
      tenantId: IDS.tenantA,
      userId: IDS.admin,
      role: 'admin' as const
    };
    const batch = await createImportBatch(
      admCtx as never,
      admin,
      intake(),
      enc('first,phone\nAdm,415-555-0883\n'),
      { db }
    );
    await dryRunContactBatch(
      admCtx as never,
      admin,
      batch.id,
      { firstName: 'first', phone: 'phone' },
      { db }
    );
    expect(await commitContactBatch(admCtx as never, admin, batch.id, { db })).toMatchObject({
      imported: 1
    });
  });
});

describe('tenant separation', () => {
  it('treats the same phone and email in two tenants as two separate contacts', async () => {
    const csv = 'first,phone,email\nShared,415-555-0891,shared@example.test\n';
    const map = { firstName: 'first', phone: 'phone', email: 'email' };
    const a = await upload(ctx.ownerA(), ownerA, csv);
    const b = await upload(ctx.ownerB(), ownerB, csv);
    const ra = await dryRunContactBatch(ctx.ownerA(), ownerA, a.id, map, {
      db
    });
    const rb = await dryRunContactBatch(ctx.ownerB(), ownerB, b.id, map, {
      db
    });
    // Tenant A's contact does not make tenant B's row a duplicate.
    expect(ra).toMatchObject({ ok: 1, duplicates: 0 });
    expect(rb).toMatchObject({ ok: 1, duplicates: 0 });
    await commitContactBatch(ctx.ownerA(), ownerA, a.id, { db });
    await commitContactBatch(ctx.ownerB(), ownerB, b.id, { db });
    const rows =
      await tdb.admin`select tenant_id, import_batch_id from contacts where primary_email = 'shared@example.test'`;
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.tenant_id === IDS.tenantA)!.import_batch_id).toBe(a.id);
    expect(rows.find((r) => r.tenant_id === IDS.tenantB)!.import_batch_id).toBe(b.id);
  });

  it("cannot reach another tenant's batch with a dry run, commit, undo or list", async () => {
    const a = await upload(ctx.ownerA(), ownerA, 'first,phone\nPrivate,415-555-0892\n');
    await expect(
      dryRunContactBatch(ctx.ownerB(), ownerB, a.id, { phone: 'phone' }, { db })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(commitContactBatch(ctx.ownerB(), ownerB, a.id, { db })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    await expect(undoImportBatch(ctx.ownerB(), ownerB, a.id, { db })).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
    expect((await listImportBatches(ctx.ownerB(), ownerB, { db })).map((x) => x.id)).not.toContain(
      a.id
    );
    expect((await listImportBatches(ctx.ownerA(), ownerA, { db })).map((x) => x.id)).toContain(
      a.id
    );
  });

  it("does not undo into the other tenant's contacts", async () => {
    const csv = 'first,phone\nUndoMe,415-555-0893\n';
    const map = { firstName: 'first', phone: 'phone' };
    const a = await upload(ctx.ownerA(), ownerA, csv);
    const b = await upload(ctx.ownerB(), ownerB, csv);
    for (const [c, actor, id] of [
      [ctx.ownerA(), ownerA, a.id],
      [ctx.ownerB(), ownerB, b.id]
    ] as const) {
      await dryRunContactBatch(c, actor, id, map, { db });
      await commitContactBatch(c, actor, id, { db });
    }
    await undoImportBatch(ctx.ownerA(), ownerA, a.id, { db });
    expect(await countBatchContacts(a.id)).toBe(0);
    expect(await countBatchContacts(b.id)).toBe(1);
  });
});
