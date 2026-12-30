// Offline fake world for the view-as service (KOS-199). No database and no network: a tiny in-memory
// store stands in for Postgres, and the module mocks below route `withTenant`, `withPlatform`,
// `audit` and the rate limiter to it. Synthetic data only.
//
// What this fake does NOT prove: Postgres row-level security, the READ ONLY transaction and the
// audit_log trigger/grants. Those stay with tests/integration/view-as.test.ts (needs Postgres).
import { getTableColumns, type AnyColumn } from 'drizzle-orm';
import * as schema from '@/server/db/schema';
import { RateLimitedError } from '@/server/errors';
import { tenantContextSchema, platformContextSchema } from '@/server/tenancy/context';

import type { Cond } from './view-as-cond';


export type AuditRecord = {
  action: string;
  entity: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  ip?: string;
  userAgent?: string;
  /** The session context the row was written under (actor, tenant, impersonator come from here). */
  ctx: Record<string, unknown>;
};

export const IDS = {
  adminUser: '00000000-0000-4000-8000-0000000000a1',
  vaUser: '00000000-0000-4000-8000-0000000000a2',
  otherAdmin: '00000000-0000-4000-8000-0000000000a3',
  tenantA: '00000000-0000-4000-8000-00000000000a',
  tenantB: '00000000-0000-4000-8000-00000000000b',
  tenantGone: '00000000-0000-4000-8000-00000000000c'
};

type Row = Record<string, unknown>;

export const world = {
  tables: new Map<string, Row[]>(),
  audits: [] as AuditRecord[],
  executed: [] as { text: string; ctx: Record<string, unknown> }[],
  txCtxs: [] as { kind: 'tenant' | 'platform'; ctx: Record<string, unknown> }[],
  overview: [] as { tenant_id: string; name: string; status: string }[],
  rateCount: new Map<string, number>(),
  rateLimit: 20,
  seq: 0,
  reset() {
    this.tables = new Map([
      [
        'tenants',
        [
          { id: IDS.tenantA, name: 'Synthetic Roofing A', status: 'active' },
          { id: IDS.tenantB, name: 'Synthetic Remodeling B', status: 'active' },
          { id: IDS.tenantGone, name: 'Synthetic Offboarded C', status: 'offboarded' }
        ]
      ],
      ['impersonation_sessions', []]
    ]);
    this.audits = [];
    this.executed = [];
    this.txCtxs = [];
    this.rateCount = new Map();
    this.rateLimit = 20;
    this.seq = 0;
    this.overview = [
      { tenant_id: IDS.tenantA, name: 'Synthetic Roofing A', status: 'active' },
      { tenant_id: IDS.tenantB, name: 'Synthetic Remodeling B', status: 'onboarding' },
      { tenant_id: IDS.tenantGone, name: 'Synthetic Offboarded C', status: 'offboarded' }
    ];
  },
  sessions(): Row[] {
    return this.tables.get('impersonation_sessions')!;
  },
  auditsOf(action: string) {
    return this.audits.filter((a) => a.action === action);
  }
};
world.reset();

function tableName(table: object): string {
  const sym = Object.getOwnPropertySymbols(table).find((s) => s.toString().includes('Name'));
  return (table as Record<symbol, string>)[sym!];
}
const propOf = (table: object, dbName: string): string => {
  const entry = Object.entries(getTableColumns(table as never)).find(
    ([, c]) => (c as AnyColumn).name === dbName
  );
  return entry![0];
};
const matches = (table: object, row: Row, c: Cond): boolean =>
  c.t === 'and'
    ? c.c.every((x) => matches(table, row, x))
    : c.t === 'null'
      ? row[propOf(table, c.name)] == null
      : row[propOf(table, c.name)] === c.val;

function fakeTx(ctx: Record<string, unknown>) {
  const rows = (table: object) => world.tables.get(tableName(table)) ?? [];
  return {
    ctx,
    select(fields?: Record<string, AnyColumn>) {
      let table: object;
      let where: Cond | undefined;
      const b = {
        from(t: object) {
          table = t;
          return b;
        },
        where(c: Cond) {
          where = c;
          return b;
        },
        limit(n: number) {
          const found = rows(table)
            .filter((r) => !where || matches(table, r, where))
            .slice(0, n)
            .map((r) =>
              fields
                ? Object.fromEntries(
                    Object.entries(fields).map(([k, col]) => [k, r[propOf(table, col.name)]])
                  )
                : { ...r }
            );
          return Promise.resolve(found);
        }
      };
      return b;
    },
    insert(table: object) {
      return {
        values(v: Row) {
          const row: Row = {
            id: `10000000-0000-4000-8000-${String(++world.seq).padStart(12, '0')}`,
            endedAt: null,
            endedReason: null,
            ...v
          };
          rows(table).push(row);
          return { returning: () => Promise.resolve([{ id: row.id }]) };
        }
      };
    },
    update(table: object) {
      return {
        set(s: Row) {
          return {
            where(c: Cond) {
              for (const r of rows(table)) if (matches(table, r, c)) Object.assign(r, s);
              return Promise.resolve();
            }
          };
        }
      };
    },
    execute(q: { queryChunks?: unknown[] }) {
      const text = (q.queryChunks ?? [])
        .map((c) => (c as { value?: string[] }).value?.join('') ?? '')
        .join('');
      world.executed.push({ text, ctx });
      return Promise.resolve(text.includes('admin_tenant_overview') ? world.overview : []);
    }
  };
}

export function tenancyMock() {
  return {
    withTenant: async (ctx: object, fn: (tx: unknown) => unknown) => {
      const parsed = tenantContextSchema.parse(ctx); // same validation as the real one
      world.txCtxs.push({ kind: 'tenant', ctx: parsed });
      return fn(fakeTx(parsed));
    },
    withPlatform: async (ctx: object, fn: (tx: unknown) => unknown) => {
      const parsed = platformContextSchema.parse(ctx);
      world.txCtxs.push({ kind: 'platform', ctx: parsed });
      return fn(fakeTx(parsed));
    }
  };
}

export const auditMock = () => ({
  audit: async (tx: { ctx: Record<string, unknown> }, input: Omit<AuditRecord, 'ctx'>) => {
    world.audits.push({ ...input, ctx: tx.ctx });
  }
});

export const rateLimitMock = async (importOriginal: () => Promise<Record<string, unknown>>) => ({
  ...(await importOriginal()),
  enforceRateLimit: async (_db: unknown, rule: { name: string }, subject: string) => {
    const k = `${rule.name}:${subject}`;
    const n = (world.rateCount.get(k) ?? 0) + 1;
    world.rateCount.set(k, n);
    if (n > world.rateLimit) throw new RateLimitedError(60);
  }
});


/** Any unmocked network or DB use fails the test loudly. */
export function blockNetwork(vi: { stubGlobal: (n: string, v: unknown) => void }) {
  vi.stubGlobal('fetch', () => {
    throw new Error('Unmocked network call (fetch) in an offline test');
  });
}
export const dbClientMock = async (importOriginal: () => Promise<Record<string, unknown>>) => ({
  ...(await importOriginal()),
  getDb: () => {
    throw new Error('Unmocked database access (getDb) in an offline test');
  }
});
export { schema };
