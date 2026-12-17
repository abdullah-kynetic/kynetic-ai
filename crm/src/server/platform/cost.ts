import { sql } from 'drizzle-orm';
import { neutralizeCsvCell } from '../contacts/export';
import { getDb, type Db } from '../db/client';
import { AppError } from '../errors';
import { enforceApiRateLimit } from '../security/rate-limit';
import { withPlatform, withSystem, type PlatformContext } from '../tenancy';

// SPEC-7-10 sections 3, 5 and 10: the per-client cost report and the list of load-test runs. Costs, never
// prices. A cell whose source is missing is null, shown as "unknown", never zero (A8). Each read is
// audited by the SQL function (A13).

type Options = { db?: Db; now?: Date };

export type CostRow = {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  usageDays: number;
  callCount: number | null;
  callMinutes: number | null;
  callCostCents: number | null;
  smsCount: number | null;
  emailCount: number | null;
  messageCostCents: number | null;
  aiCostCents: number | null;
  costUnknown: boolean;
  totalCostCents: number | null;
  capCents: number | null;
  dbBytes: number | null;
  storageBytes: number | null;
  sizeTakenAt: string | null;
};

export type ScaleRun = {
  id: string;
  runAt: string;
  gitSha: string;
  environment: string;
  tenantCount: number;
  scenario: string;
  durationSeconds: number;
  passed: boolean;
  notes: string | null;
  results: Record<string, unknown>;
};

const num = (v: unknown): number | null => (v == null ? null : Number(v));
const iso = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();

/** "YYYY-MM" to the first day; a missing month means the current UTC month. Anything else is refused. */
export function costMonthStart(month: string | undefined, now = new Date()): string {
  if (month === undefined || month === '') {
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
  }
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) throw new AppError('VALIDATION_FAILED', { fieldErrors: { month: ['month'] } });
  return `${match[1]}-${match[2]}-01`;
}

export async function costReport(
  ctx: PlatformContext,
  month: string | undefined,
  opts: Options = {}
): Promise<{ month: string; rows: CostRow[] }> {
  const start = costMonthStart(month, opts.now);
  const rows = (await withPlatform(
    ctx,
    (tx) => tx.execute(sql`select * from platform_tenant_cost_month(${start}::date)`),
    { db: opts.db }
  )) as unknown as Record<string, unknown>[];
  return { month: start.slice(0, 7), rows: rows.map(toCostRow) };
}

/** The CLI read (`bun run cost:report`): the system role, audited with no person attached. */
export async function costReportAsSystem(
  month: string | undefined,
  opts: Options = {}
): Promise<{ month: string; rows: CostRow[] }> {
  const start = costMonthStart(month, opts.now);
  const rows = (await withSystem(
    (tx) => tx.execute(sql`select * from platform_tenant_cost_month(${start}::date)`),
    { db: opts.db }
  )) as unknown as Record<string, unknown>[];
  return { month: start.slice(0, 7), rows: rows.map(toCostRow) };
}

function toCostRow(r: Record<string, unknown>): CostRow {
  const llm = num(r.llm_cost_micros);
  const unknown = r.cost_unknown === true;
  return {
    tenantId: String(r.tenant_id),
    tenantName: String(r.tenant_name),
    tenantSlug: String(r.tenant_slug),
    usageDays: Number(r.usage_days),
    callCount: num(r.call_count),
    callMinutes: r.call_seconds == null ? null : Math.round(Number(r.call_seconds) / 6) / 10,
    callCostCents: num(r.call_cost_cents),
    smsCount: num(r.sms_count),
    emailCount: num(r.email_count),
    messageCostCents: num(r.message_cost_cents),
    // Rounded up, as on the usage page, so a nonzero spend never shows as $0.00.
    aiCostCents: llm == null || unknown ? null : Math.ceil(llm / 10_000),
    costUnknown: unknown,
    totalCostCents: num(r.total_cost_cents),
    capCents: num(r.cap_cents),
    dbBytes: num(r.db_bytes),
    storageBytes: num(r.storage_bytes),
    sizeTakenAt: iso(r.snapshot_at)
  };
}

/** The API read: staff only (the route checks), rate limited per staff user, audited in SQL. */
export async function costReportForApi(
  ctx: PlatformContext,
  month: string | undefined,
  opts: Options = {}
) {
  await enforceApiRateLimit(opts.db ?? getDb(), ctx.userId, opts.now);
  return costReport(ctx, month, opts);
}

export async function listScaleRuns(
  ctx: PlatformContext,
  limit = 10,
  opts: Options = {}
): Promise<ScaleRun[]> {
  const rows = (await withPlatform(
    ctx,
    (tx) => tx.execute(sql`select * from platform_scale_runs(${limit}::int)`),
    { db: opts.db }
  )) as unknown as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    runAt: iso(r.run_at)!,
    gitSha: String(r.git_sha),
    environment: String(r.environment),
    tenantCount: Number(r.tenant_count),
    scenario: String(r.scenario),
    durationSeconds: Number(r.duration_seconds),
    passed: r.passed === true,
    notes: r.notes == null ? null : String(r.notes),
    results: (r.results ?? {}) as Record<string, unknown>
  }));
}

const cell = (v: number | null) => (v == null ? 'unknown' : v);

export function costCsv(rows: CostRow[]): string {
  const header = [
    'client',
    'slug',
    'calls',
    'minutes',
    'call_cost_cents',
    'texts',
    'emails',
    'message_cost_cents',
    'ai_cost_cents',
    'total_cost_cents',
    'cap_cents',
    'db_bytes',
    'storage_bytes'
  ];
  const lines = rows.map((r) =>
    [
      r.tenantName,
      r.tenantSlug,
      cell(r.callCount),
      cell(r.callMinutes),
      cell(r.callCostCents),
      cell(r.smsCount),
      cell(r.emailCount),
      cell(r.messageCostCents),
      cell(r.aiCostCents),
      cell(r.totalCostCents),
      r.capCents ?? '',
      cell(r.dbBytes),
      cell(r.storageBytes)
    ]
      .map(neutralizeCsvCell)
      .join(',')
  );
  return [header.map(neutralizeCsvCell).join(','), ...lines].join('\n') + '\n';
}

const money = (c: number | null) => (c == null ? 'unknown' : `$${(c / 100).toFixed(2)}`);
const md = (v: string | number) => String(v).replace(/[|\r\n]/g, ' ');

export function costMarkdown(month: string, rows: CostRow[]): string {
  const head =
    '| Client | Calls | Minutes | Texts | Emails | Calls cost | Messages cost | AI cost | Total | Cap | DB bytes | Storage bytes |\n' +
    '|---|---|---|---|---|---|---|---|---|---|---|---|';
  const body = rows.map(
    (r) =>
      `| ${md(r.tenantName)} | ${cell(r.callCount)} | ${cell(r.callMinutes)} | ${cell(r.smsCount)} | ${cell(r.emailCount)} | ${money(r.callCostCents)} | ${money(r.messageCostCents)} | ${money(r.aiCostCents)} | ${money(r.totalCostCents)} | ${r.capCents == null ? 'none' : money(r.capCents)} | ${cell(r.dbBytes)} | ${cell(r.storageBytes)} |`
  );
  return [`# Cost per client, ${month}`, '', 'Costs, not prices.', '', head, ...body, ''].join(
    '\n'
  );
}
