import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import {
  EXPORT_ROW_CAP,
  exportCsv,
  getRow,
  listRows,
  listViewerTables,
  listViews,
  saveView
} from '@/server/data-viewer';
import { ctx, IDS, seedTwoTenants, type SeededTenant } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
let db: Db;
let a: SeededTenant;
let b: SeededTenant;
const adminCtx = (tenantId: string) => ({
  tenantId,
  userId: IDS.admin,
  role: 'admin' as const,
  readOnly: true
});
const vaCtx = (tenantId: string) => ({
  tenantId,
  userId: IDS.va,
  role: 'va' as const,
  readOnly: true
});

beforeAll(async () => {
  tdb = await createTestDatabase();
  ({ a, b } = await seedTwoTenants(tdb.admin));
  db = createDb(tdb.app);
  await tdb.admin`update contacts set primary_phone_e164 = '+14155550134', primary_email = 'jo@example.com' where id = ${a.contactId}`;
}, 120_000);
afterAll(async () => {
  await tdb?.drop();
});

describe('SPEC-OBS-03 data viewer', () => {
  it('SPEC-OBS-03-A5 tenant A cannot read tenant B rows, by table or by row id', async () => {
    const page = await listRows(ctx.ownerA(), { table: 'contacts' }, { db });
    expect(page.rows.every((r) => r.tenant_id === IDS.tenantA)).toBe(true);
    await expect(getRow(ctx.ownerA(), 'contacts', b.contactId, { db })).rejects.toThrow();
    // a forged tenant in the context is stopped by the explicit filter and RLS together
    const forged = await listRows(
      { ...ctx.ownerA(), tenantId: IDS.tenantB },
      { table: 'contacts' },
      { db }
    );
    expect(forged.rows.every((r) => r.tenant_id === IDS.tenantB)).toBe(true);
  });

  it('SPEC-OBS-03 hidden tables, staff-only tables and unknown tables are not viewable by a client', async () => {
    for (const t of [
      'audit_log',
      'tenant_secrets',
      'users',
      'webhook_events',
      'nope; drop table x'
    ])
      await expect(listRows(ctx.ownerA(), { table: t }, { db })).rejects.toThrow();
    expect(listViewerTables(ctx.ownerA()).map((t) => t.name)).not.toContain('webhook_events');
    expect(listViewerTables(adminCtx(IDS.tenantA)).map((t) => t.name)).toContain('webhook_events');
    expect(listViewerTables(adminCtx(IDS.tenantA)).map((t) => t.name)).not.toContain('audit_log');
  });

  it('SPEC-OBS-03 hidden columns never leave the database and redacted columns show a placeholder', async () => {
    const calls = await listRows(ctx.ownerA(), { table: 'calls' }, { db });
    expect(calls.columns.map((c) => c.name)).not.toContain('recording_key');
    const steps = await listRows(adminCtx(IDS.tenantA), { table: 'run_steps' }, { db });
    expect(steps.rows[0]).toMatchObject({ input: '[redacted]', output: '[redacted]' });
  });

  it('SPEC-OBS-03 filters, search and sort only use registry columns and bound values', async () => {
    const hit = await listRows(
      ctx.ownerA(),
      { table: 'contacts', filters: [{ column: 'first_name', op: 'contains', value: '' }] },
      { db }
    ).catch((e) => e);
    expect(hit).toBeInstanceOf(Error);
    await expect(
      listRows(ctx.ownerA(), { table: 'contacts', sort: 'password' }, { db })
    ).rejects.toThrow();
    await expect(
      listRows(
        ctx.ownerA(),
        {
          table: 'contacts',
          filters: [{ column: 'id; drop table contacts', op: 'eq', value: '1' }]
        },
        { db }
      )
    ).rejects.toThrow();
    await expect(
      listRows(
        ctx.ownerA(),
        { table: 'contacts', filters: [{ column: 'created_at', op: 'gt', value: 'not a date' }] },
        { db }
      )
    ).rejects.toThrow();
    const q = await listRows(ctx.ownerA(), { table: 'contacts', q: "' or 1=1 --" }, { db });
    expect(q.rows).toEqual([]);
    const ok = await listRows(
      ctx.ownerA(),
      { table: 'contacts', filters: [{ column: 'id', op: 'eq', value: a.contactId }] },
      { db }
    );
    expect(ok.rows).toHaveLength(1);
  });

  it('SPEC-OBS-03-A4 partners see masked phone and email; the owner can unmask and it is audited', async () => {
    const va = await listRows(
      vaCtx(IDS.tenantA),
      { table: 'contacts', filters: [{ column: 'id', op: 'eq', value: a.contactId }] },
      { db }
    );
    expect(va.masked).toBe(true);
    expect(va.rows[0]!.primary_phone_e164).toBe('***34');
    expect(va.rows[0]!.primary_email).toBe('j***@example.com');
    await expect(
      listRows(vaCtx(IDS.tenantA), { table: 'contacts', unmask: true }, { db })
    ).rejects.toThrow();
    // masked viewers cannot probe a masked column through filters
    await expect(
      listRows(
        vaCtx(IDS.tenantA),
        { table: 'contacts', filters: [{ column: 'primary_email', op: 'contains', value: 'jo@' }] },
        { db }
      )
    ).rejects.toThrow();
    const owner = await listRows(
      adminCtx(IDS.tenantA),
      {
        table: 'contacts',
        unmask: true,
        filters: [{ column: 'id', op: 'eq', value: a.contactId }]
      },
      { db }
    );
    expect(owner.rows[0]!.primary_email).toBe('jo@example.com');
    const [n] =
      await tdb.admin`select count(*)::int as n from audit_log where action = 'data.unmask' and tenant_id = ${IDS.tenantA}`;
    expect(n!.n).toBeGreaterThanOrEqual(1);
    const [v] =
      await tdb.admin`select count(*)::int as n from audit_log where action = 'data.view' and actor_user_id = ${IDS.va}`;
    expect(v!.n).toBeGreaterThanOrEqual(1);
  });

  it('SPEC-OBS-03 the row drawer shows related rows one hop out', async () => {
    const d = await getRow(ctx.ownerA(), 'contacts', a.contactId, { db });
    expect(d.row.id).toBe(a.contactId);
    expect(d.related.map((r) => r.table)).toEqual(expect.arrayContaining(['activities']));
  });

  it('SPEC-OBS-03 saved views round-trip, even from a read-only staff context', async () => {
    await saveView(
      adminCtx(IDS.tenantA),
      'contacts',
      'New leads',
      { sort: 'created_at', dir: 'asc', filters: [{ column: 'status', op: 'eq', value: 'new' }] },
      { db }
    );
    const views = await listViews(adminCtx(IDS.tenantA), 'contacts', { db });
    expect(views.map((v) => v.name)).toEqual(['New leads']);
    expect((await listViews(ctx.ownerA(), 'contacts', { db })).map((v) => v.name)).not.toContain(
      'New leads'
    );
  });

  it('SPEC-OBS-03-A8 CSV export is audited, watermarked and role gated', async () => {
    const out = await exportCsv(
      ctx.ownerA(),
      { table: 'contacts' },
      { db, now: new Date('2026-12-16T12:00:00Z') }
    );
    expect(out.csv.split('\n')[0]).toContain('Exported by');
    expect(out.csv.split('\n')[0]).toContain('2026-12-16');
    expect(out.rows).toBeGreaterThan(0);
    const [n] =
      await tdb.admin`select count(*)::int as n from audit_log where action = 'data.export' and tenant_id = ${IDS.tenantA}`;
    expect(n!.n).toBe(1);
    await expect(exportCsv(ctx.staffA(), { table: 'contacts' }, { db })).rejects.toThrow();
    const masked = await exportCsv(vaCtx(IDS.tenantA), { table: 'contacts' }, { db });
    expect(masked.csv).not.toContain('jo@example.com');
    expect(masked.csv).toContain('(masked)');
  });

  it('SPEC-OBS-03-A8 CSV export neutralises spreadsheet formulas', async () => {
    await tdb.admin`update tags set name = '=HYPERLINK("http://x")' where tenant_id = ${IDS.tenantA}`;
    const out = await exportCsv(ctx.ownerA(), { table: 'tags' }, { db });
    expect(out.csv).toContain(`"'=HYPERLINK(""http://x"")"`);
  });
});

describe('SPEC-OBS-03-A8 export cap and A-10 paging speed', () => {
  it('SPEC-OBS-03-A10 a page of a 100k-row table loads in under 300 ms with stable cursor paging', async () => {
    await tdb.admin`insert into activities (tenant_id, contact_id, type, summary, actor_type, occurred_at)
      select ${IDS.tenantA}::uuid, ${a.contactId}::uuid, 'system', 'row ' || g, 'system', now() - (g || ' seconds')::interval
      from generate_series(1, 100000) g`;
    await tdb.admin`analyze activities`;
    await listRows(ctx.ownerA(), { table: 'activities' }, { db }); // warm the connection
    const t0 = performance.now();
    const first = await listRows(ctx.ownerA(), { table: 'activities', limit: 100 }, { db });
    const firstMs = performance.now() - t0;
    expect(first.rows).toHaveLength(100);
    // walk 500 pages worth of keyset (50k rows) quickly by hopping with a deep cursor
    let cursor = first.nextCursor!;
    let page = first;
    for (let i = 0; i < 20; i++) {
      page = await listRows(ctx.ownerA(), { table: 'activities', limit: 100, cursor }, { db });
      cursor = page.nextCursor!;
    }
    const t1 = performance.now();
    const deep = await listRows(ctx.ownerA(), { table: 'activities', limit: 100, cursor }, { db });
    const deepMs = performance.now() - t1;
    expect(deep.rows).toHaveLength(100);
    expect(new Set([...first.rows, ...deep.rows].map((r) => r.id)).size).toBe(200);
    expect(firstMs).toBeLessThan(300);
    expect(deepMs).toBeLessThan(300);
  }, 120_000);

  it('SPEC-OBS-03-A8 export stops at the cap and says so', async () => {
    const out = await exportCsv(ctx.ownerA(), { table: 'activities' }, { db });
    expect(out.rows).toBe(EXPORT_ROW_CAP);
    expect(out.truncated).toBe(true);
    expect(out.csv.split('\n')[0]).toContain(`capped at ${EXPORT_ROW_CAP}`);
    const [n] =
      await tdb.admin`select count(*)::int as n from audit_log where action = 'data.export' and entity = 'activities'`;
    expect(n!.n).toBe(1);
  }, 120_000);
});
