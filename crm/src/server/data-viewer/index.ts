import { getTableConfig, PgTable, type PgColumn } from 'drizzle-orm/pg-core';
import { is, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import type { Db } from '../db/client';
import * as schema from '../db/schema';
import { neutralizeCsvCell } from '../contacts/export';
import { AppError, ValidationError } from '../errors';
import { maskText } from '../history/mask';
import { withTenant, type TenantContextInput } from '../tenancy';
import { VIEWER_REGISTRY, type ViewerTable } from './registry';

// SPEC-O3 safe data viewer: a read-only table browser over the registry. Not a SQL console. Table
// and column names come only from the registry and the drizzle schema, never from user text; values
// are always bound parameters. Tenant isolation is RLS (withTenant) plus an explicit tenant filter.

export const VIEWER_PAGE_SIZES = [25, 50, 100] as const;
export const EXPORT_ROW_CAP = 10_000;
const STAFF = new Set(['admin', 'va']);
const CLIENT_ROLES = new Set(['owner', 'staff']);

export type ColumnMeta = {
  name: string;
  sqlType: string;
  kind: 'text' | 'number' | 'boolean' | 'time' | 'json' | 'other';
  notNull: boolean;
};
type Fk = { column: string; foreignTable: string; foreignColumn: string };
type TableMeta = { name: string; columns: ColumnMeta[]; fks: Fk[] };

const TABLES = new Map<string, TableMeta>();
for (const v of Object.values(schema)) {
  if (!is(v, PgTable)) continue;
  const c = getTableConfig(v);
  const fks: Fk[] = [];
  for (const fk of c.foreignKeys) {
    const ref = fk.reference();
    const ft = getTableConfig(ref.foreignTable).name;
    // Drizzle lists composite (tenant_id, x) keys in different orders locally and remotely, so pair
    // them after setting tenant_id aside rather than by position.
    const local = ref.columns.map((c) => c.name);
    const foreign = ref.foreignColumns.map((c) => c.name);
    const l = local.length === 1 ? local : local.filter((n) => n !== 'tenant_id');
    const f = foreign.length === 1 ? foreign : foreign.filter((n) => n !== 'tenant_id');
    if (l.length === 1 && f.length === 1)
      fks.push({ column: l[0]!, foreignTable: ft, foreignColumn: f[0]! });
  }
  TABLES.set(c.name, { name: c.name, columns: c.columns.map(colMeta), fks });
}
// Some foreign keys exist only in the SQL migrations. A column named `<thing>_id` that points at a
// table named after the thing counts as one hop out, so the drawer finds those rows too.
for (const meta of TABLES.values()) {
  const declared = new Set(meta.fks.map((f) => f.column));
  for (const col of meta.columns) {
    const m = /^(.+)_id$/.exec(col.name);
    if (!m || declared.has(col.name) || col.name === 'tenant_id' || col.name === 'external_id')
      continue;
    const base = m[1]!;
    const target = [`${base}s`, base.replace(/y$/, 'ies'), base].find(
      (t) => t !== meta.name && TABLES.has(t)
    );
    if (target) meta.fks.push({ column: col.name, foreignTable: target, foreignColumn: 'id' });
  }
}

function colMeta(col: PgColumn): ColumnMeta {
  const sqlType = col.getSQLType();
  const kind: ColumnMeta['kind'] = sqlType.endsWith('[]')
    ? 'other'
    : /json/.test(sqlType)
      ? 'json'
      : /timestamp|date/.test(sqlType)
        ? 'time'
        : /int|numeric|real|double|serial/.test(sqlType)
          ? 'number'
          : sqlType === 'boolean'
            ? 'boolean'
            : /text|char|uuid|citext|inet/.test(sqlType)
              ? 'text'
              : 'other';
  return { name: col.name, sqlType, kind, notNull: col.notNull };
}

export const schemaTableNames = (): string[] => [...TABLES.keys()].sort();
export const schemaColumns = (table: string): ColumnMeta[] => TABLES.get(table)?.columns ?? [];

export type ViewerAccess = {
  staffView: boolean;
  canUnmask: boolean;
  canExport: boolean;
};

export function viewerAccess(ctx: TenantContextInput): ViewerAccess {
  const role = String(ctx.role);
  if (!STAFF.has(role) && !CLIENT_ROLES.has(role)) throw new AppError('FORBIDDEN');
  return { staffView: STAFF.has(role), canUnmask: role === 'admin', canExport: role !== 'staff' };
}

function entryFor(ctx: TenantContextInput, table: string): ViewerTable {
  const access = viewerAccess(ctx);
  const e = VIEWER_REGISTRY[table];
  if (!e || e.decision === 'hidden' || !TABLES.has(table)) throw new AppError('NOT_FOUND');
  if (!access.staffView && !e.clientSafe) throw new AppError('NOT_FOUND');
  return e;
}

export type ViewerTableInfo = { name: string; label: string };
export function listViewerTables(ctx: TenantContextInput): ViewerTableInfo[] {
  const access = viewerAccess(ctx);
  return Object.entries(VIEWER_REGISTRY)
    .filter((e): e is [string, ViewerTable] => e[1].decision !== 'hidden' && TABLES.has(e[0]))
    .filter(([, e]) => access.staffView || e.clientSafe)
    .map(([name, e]) => ({ name, label: e.label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

type Visible = { cols: ColumnMeta[]; entry: ViewerTable };
function visible(ctx: TenantContextInput, table: string): Visible {
  const entry = entryFor(ctx, table);
  const hide = new Set(entry.hide ?? []);
  return { entry, cols: schemaColumns(table).filter((c) => !hide.has(c.name)) };
}

// ---------- input ----------
export const FILTER_OPS = [
  'eq',
  'neq',
  'contains',
  'gt',
  'gte',
  'lt',
  'lte',
  'is_null',
  'not_null'
] as const;
export const filterSchema = z.strictObject({
  column: z.string().min(1).max(80),
  op: z.enum(FILTER_OPS),
  value: z.string().max(200).optional()
});
export type ViewerFilter = z.infer<typeof filterSchema>;

export const listInput = z.strictObject({
  table: z.string().min(1).max(80),
  sort: z.string().max(80).optional(),
  dir: z.enum(['asc', 'desc']).default('desc'),
  filters: z.array(filterSchema).max(5).default([]),
  q: z.string().trim().max(100).optional(),
  columns: z.array(z.string().max(80)).max(80).optional(),
  limit: z
    .number()
    .int()
    .refine((n) => (VIEWER_PAGE_SIZES as readonly number[]).includes(n))
    .default(50),
  cursor: z.string().max(400).optional(),
  unmask: z.boolean().default(false)
});
export type ViewerListInput = z.input<typeof listInput>;

export type ViewerRow = Record<string, unknown>;
export type ViewerPage = {
  table: string;
  label: string;
  columns: ColumnMeta[];
  sortable: string[];
  sort: string;
  dir: 'asc' | 'desc';
  rows: ViewerRow[];
  nextCursor: string | null;
  masked: boolean;
  redacted: string[];
};

const q = (n: string) => sql.identifier(n);

function checkMask(ctx: TenantContextInput, unmask: boolean): boolean {
  const access = viewerAccess(ctx);
  if (unmask && !access.canUnmask) throw new AppError('FORBIDDEN');
  return access.staffView && !unmask;
}

function build(
  ctx: TenantContextInput,
  v: Visible,
  table: string,
  input: z.output<typeof listInput>,
  masked: boolean
) {
  const { entry, cols } = v;
  const byName = new Map(cols.map((c) => [c.name, c]));
  const redacted = new Set(entry.redact ?? []);
  const pii = new Set([...(entry.pii ?? []), ...(entry.piiText ?? [])]);
  const sort = input.sort ?? entry.defaultSort;
  if (!entry.sortable.includes(sort)) throw new ValidationError({ sort: ['not sortable'] });

  const where: SQL[] = [sql`${q('tenant_id')} = ${ctx.tenantId}::uuid`];
  for (const f of input.filters) {
    const col = byName.get(f.column);
    if (!col || redacted.has(f.column))
      throw new ValidationError({ filters: [`unknown column ${f.column}`] });
    if (masked && pii.has(f.column))
      throw new ValidationError({ filters: [`${f.column} is masked`] });
    const id = q(col.name);
    if (f.op === 'is_null') where.push(sql`${id} is null`);
    else if (f.op === 'not_null') where.push(sql`${id} is not null`);
    else {
      if (f.value === undefined || f.value === '')
        throw new ValidationError({ filters: [`${f.column} needs a value`] });
      if (f.op === 'contains')
        where.push(sql`${id}::text ilike ${'%' + f.value.replace(/[\\%_]/g, '\\$&') + '%'}`);
      else {
        if (col.kind === 'json' || col.kind === 'other')
          throw new ValidationError({ filters: [`${f.column} supports contains only`] });
        const val = sql`${f.value}::${sql.raw(col.sqlType)}`;
        const cmp = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[f.op]!;
        where.push(sql`${id} ${sql.raw(cmp)} ${val}`);
      }
    }
  }
  if (input.q) {
    const cols = (entry.search ?? []).filter((c) => byName.has(c) && !(masked && pii.has(c)));
    if (cols.length) {
      const pat = '%' + input.q.replace(/[\\%_]/g, '\\$&') + '%';
      where.push(
        sql`(${sql.join(
          cols.map((c) => sql`${q(c)}::text ilike ${pat}`),
          sql` or `
        )})`
      );
    }
  }
  const chosen = input.columns?.length
    ? cols.filter((c) => c.name === 'id' || input.columns!.includes(c.name))
    : cols;
  const sortMeta = byName.get(sort);
  if (!sortMeta) throw new ValidationError({ sort: ['not available'] });
  if (input.cursor) {
    let cur: { v: string; id: string };
    try {
      cur = z
        .strictObject({ v: z.string(), id: z.string().uuid() })
        .parse(JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8')));
    } catch {
      throw new ValidationError({ cursor: ['invalid'] });
    }
    const cmp = input.dir === 'desc' ? '<' : '>';
    where.push(
      sql`(${q(sort)}, ${q('id')}) ${sql.raw(cmp)} (${cur.v}::${sql.raw(sortMeta.sqlType)}, ${cur.id}::uuid)`
    );
  }
  const select = sql.join(
    chosen.map((c) => (redacted.has(c.name) ? sql`'[redacted]'::text as ${q(c.name)}` : q(c.name))),
    sql`, `
  );
  const dir = sql.raw(input.dir === 'desc' ? 'desc' : 'asc');
  return { chosen, select, where: sql.join(where, sql` and `), sort, dir, sortMeta };
}

function mask(v: unknown): unknown {
  if (typeof v === 'string') {
    if (v.includes('@')) return maskText(v);
    const digits = v.replace(/\D/g, '');
    return digits.length >= 7 ? `***${digits.slice(-2)}` : '***';
  }
  if (Array.isArray(v)) return v.map(mask);
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mask(x)]));
  return v;
}
function maskFree(v: unknown): unknown {
  if (typeof v === 'string') return maskText(v);
  if (Array.isArray(v)) return v.map(maskFree);
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskFree(x)]));
  return v;
}

function shape(entry: ViewerTable, raw: Record<string, unknown>, masked: boolean): ViewerRow {
  const out: ViewerRow = {};
  const pii = new Set(entry.pii ?? []);
  const piiText = new Set(entry.piiText ?? []);
  for (const [k, v0] of Object.entries(raw)) {
    if (k === '__cur') continue;
    let v: unknown = v0 instanceof Date ? v0.toISOString() : v0;
    if (typeof v === 'bigint') v = v.toString();
    if (masked && v != null && pii.has(k)) v = mask(v);
    else if (masked && v != null && piiText.has(k)) v = maskFree(v);
    out[k] = v;
  }
  return out;
}

const PG_BAD_INPUT = new Set(['22P02', '22007', '22003', '22008', '22001', '22021']);
async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const code =
      (e as { code?: string; cause?: { code?: string } }).code ??
      (e as { cause?: { code?: string } }).cause?.code;
    if (code && PG_BAD_INPUT.has(code))
      throw new ValidationError({ filters: ['a filter value does not fit its column'] });
    throw e;
  }
}

const rowsOf = (r: unknown) => Array.from(r as Record<string, unknown>[]);

export async function listRows(
  ctx: TenantContextInput,
  rawInput: ViewerListInput,
  opts: { db?: Db } = {}
): Promise<ViewerPage> {
  const input = listInput.parse(rawInput);
  const v = visible(ctx, input.table);
  const masked = checkMask(ctx, input.unmask);
  const b = build(ctx, v, input.table, input, masked);
  return guarded(() =>
    withTenant(
      ctx,
      async (tx) => {
        const res = rowsOf(
          await tx.execute(sql`select ${b.select}, ${q(b.sort)}::text as __cur from ${q(input.table)}
            where ${b.where} order by ${q(b.sort)} ${b.dir}, ${q('id')} ${b.dir} limit ${input.limit + 1}`)
        );
        const page = res.slice(0, input.limit);
        const last = page[page.length - 1];
        // Staff opens are audited: opening the first page of a table is one open (SPEC-O3 section 7).
        if (viewerAccess(ctx).staffView && !input.cursor) {
          await audit(tx, {
            action: input.unmask ? 'data.unmask' : 'data.view',
            entity: input.table,
            after: { filters: input.filters, q: input.q ?? null }
          });
        }
        return {
          table: input.table,
          label: v.entry.label,
          columns: b.chosen,
          sortable: v.entry.sortable,
          sort: b.sort,
          dir: input.dir,
          rows: page.map((r) => shape(v.entry, r, masked)),
          nextCursor:
            res.length > input.limit && last
              ? Buffer.from(
                  JSON.stringify({ v: String(last.__cur), id: String(last.id) })
                ).toString('base64url')
              : null,
          masked,
          redacted: v.entry.redact ?? []
        };
      },
      opts
    )
  );
}

// ---------- row drawer ----------
export type RelatedGroup = {
  table: string;
  label: string;
  via: string;
  count: number;
  more: boolean;
  rows: { id: string; summary: string }[];
};
export type ViewerRowDetail = {
  table: string;
  label: string;
  row: ViewerRow;
  columns: ColumnMeta[];
  masked: boolean;
  /** One hop out: rows in other viewable tables that point at this row. */
  related: RelatedGroup[];
  /** One hop out: the rows this row points at. */
  parents: { table: string; label: string; id: string; via: string }[];
};

export async function getRow(
  ctx: TenantContextInput,
  table: string,
  id: string,
  opts: { db?: Db; unmask?: boolean } = {}
): Promise<ViewerRowDetail> {
  const rowId = z.string().uuid().safeParse(id);
  if (!rowId.success) throw new AppError('NOT_FOUND');
  const v = visible(ctx, table);
  const masked = checkMask(ctx, opts.unmask ?? false);
  const redacted = new Set(v.entry.redact ?? []);
  const select = sql.join(
    v.cols.map((c) => (redacted.has(c.name) ? sql`'[redacted]'::text as ${q(c.name)}` : q(c.name))),
    sql`, `
  );
  return withTenant(
    ctx,
    async (tx) => {
      const [raw] = rowsOf(
        await tx.execute(
          sql`select ${select} from ${q(table)} where ${q('id')} = ${rowId.data}::uuid and ${q('tenant_id')} = ${ctx.tenantId}::uuid`
        )
      );
      if (!raw) throw new AppError('NOT_FOUND');
      const related: RelatedGroup[] = [];
      for (const [other, e] of Object.entries(VIEWER_REGISTRY)) {
        if (e.decision === 'hidden') continue;
        if (!viewerAccess(ctx).staffView && !e.clientSafe) continue;
        const meta = TABLES.get(other);
        if (!meta || other === table) continue;
        for (const fk of meta.fks.filter(
          (f) => f.foreignTable === table && f.foreignColumn === 'id'
        )) {
          const rows = rowsOf(
            await tx.execute(sql`select ${q('id')}::text as id, ${q(e.defaultSort)}::text as sort from ${q(other)}
              where ${q(fk.column)} = ${rowId.data}::uuid and ${q('tenant_id')} = ${ctx.tenantId}::uuid
              order by ${q(e.defaultSort)} desc, ${q('id')} desc limit 6`)
          );
          if (rows.length)
            related.push({
              table: other,
              label: e.label,
              via: fk.column,
              count: Math.min(rows.length, 5),
              more: rows.length > 5,
              rows: rows.slice(0, 5).map((r) => ({ id: String(r.id), summary: String(r.sort) }))
            });
        }
      }
      const parents: ViewerRowDetail['parents'] = [];
      for (const fk of TABLES.get(table)!.fks.filter((f) => f.foreignColumn === 'id')) {
        const e = VIEWER_REGISTRY[fk.foreignTable];
        const val = (raw as Record<string, unknown>)[fk.column];
        if (!e || e.decision === 'hidden' || !val) continue;
        if (!viewerAccess(ctx).staffView && !e.clientSafe) continue;
        parents.push({ table: fk.foreignTable, label: e.label, id: String(val), via: fk.column });
      }
      if (viewerAccess(ctx).staffView)
        await audit(tx, {
          action: masked ? 'data.view_row' : 'data.unmask',
          entity: table,
          entityId: rowId.data
        });
      return {
        table,
        label: v.entry.label,
        row: shape(v.entry, raw as Record<string, unknown>, masked),
        columns: v.cols,
        masked,
        related,
        parents
      };
    },
    opts
  );
}

// ---------- CSV export ----------
export type ViewerExport = { filename: string; csv: string; rows: number; truncated: boolean };

/** Capped, audited and watermarked. A client's staff user is not allowed to export (SPEC-O3 A-8). */
export async function exportCsv(
  ctx: TenantContextInput,
  rawInput: ViewerListInput,
  opts: { db?: Db; now?: Date } = {}
): Promise<ViewerExport> {
  if (!viewerAccess(ctx).canExport) throw new AppError('FORBIDDEN');
  const input = listInput.parse({ ...rawInput, cursor: undefined, limit: 100 });
  const v = visible(ctx, input.table);
  const masked = checkMask(ctx, input.unmask);
  const b = build(ctx, v, input.table, input, masked);
  const now = opts.now ?? new Date();
  return guarded(() =>
    withTenant(
      ctx,
      async (tx) => {
        const res = rowsOf(
          await tx.execute(sql`select ${b.select} from ${q(input.table)} where ${b.where}
            order by ${q(b.sort)} ${b.dir}, ${q('id')} ${b.dir} limit ${EXPORT_ROW_CAP + 1}`)
        );
        const truncated = res.length > EXPORT_ROW_CAP;
        const rows = res.slice(0, EXPORT_ROW_CAP).map((r) => shape(v.entry, r, masked));
        const cell = (x: unknown) =>
          neutralizeCsvCell(x !== null && typeof x === 'object' ? JSON.stringify(x) : x);
        const mark = `# Exported by ${ctx.userId ?? 'unknown'} on ${now.toISOString()} from ${input.table}${masked ? ' (masked)' : ''}${truncated ? ` (capped at ${EXPORT_ROW_CAP} rows)` : ''}`;
        const csv =
          [
            neutralizeCsvCell(mark),
            b.chosen.map((c) => neutralizeCsvCell(c.name)).join(','),
            ...rows.map((r) => b.chosen.map((c) => cell(r[c.name])).join(','))
          ].join('\n') + '\n';
        await audit(tx, {
          action: 'data.export',
          entity: input.table,
          after: {
            rows: rows.length,
            truncated,
            masked,
            filters: input.filters,
            q: input.q ?? null
          }
        });
        return {
          filename: `${input.table}-${now.toISOString().slice(0, 10)}.csv`,
          csv,
          rows: rows.length,
          truncated
        };
      },
      opts
    )
  );
}

// ---------- saved views ----------
export const viewConfigSchema = z.strictObject({
  sort: z.string().max(80).optional(),
  dir: z.enum(['asc', 'desc']).optional(),
  filters: z.array(filterSchema).max(5).default([]),
  q: z.string().max(100).optional(),
  columns: z.array(z.string().max(80)).max(80).optional()
});
export type SavedView = { id: string; name: string; config: z.output<typeof viewConfigSchema> };

export async function listViews(
  ctx: TenantContextInput,
  table: string,
  opts: { db?: Db } = {}
): Promise<SavedView[]> {
  entryFor(ctx, table);
  return withTenant(
    ctx,
    async (tx) =>
      rowsOf(
        await tx.execute(
          sql`select id, name, config from data_viewer_views where table_name = ${table} and user_id = app_user_id() order by name`
        )
      ).map((r) => ({
        id: String(r.id),
        name: String(r.name),
        config: viewConfigSchema.parse(r.config)
      })),
    opts
  );
}

/** A viewer preference, not business data, so it writes even in a read-only staff context. */
export async function saveView(
  ctx: TenantContextInput,
  table: string,
  name: string,
  config: unknown,
  opts: { db?: Db } = {}
): Promise<void> {
  entryFor(ctx, table);
  const cfg = viewConfigSchema.parse(config);
  const nm = z.string().trim().min(1).max(80).parse(name);
  await withTenant(
    { ...ctx, readOnly: false },
    async (tx) => {
      await tx.execute(sql`insert into data_viewer_views (tenant_id, user_id, table_name, name, config)
        values (${ctx.tenantId}::uuid, app_user_id(), ${table}, ${nm}, ${JSON.stringify(cfg)}::jsonb)
        on conflict (tenant_id, user_id, table_name, name) do update set config = excluded.config`);
    },
    opts
  );
}

export async function deleteView(
  ctx: TenantContextInput,
  id: string,
  opts: { db?: Db } = {}
): Promise<void> {
  const vid = z.string().uuid().parse(id);
  await withTenant(
    { ...ctx, readOnly: false },
    async (tx) => {
      await tx.execute(
        sql`delete from data_viewer_views where id = ${vid}::uuid and user_id = app_user_id()`
      );
    },
    opts
  );
}
