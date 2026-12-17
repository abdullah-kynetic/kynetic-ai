import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { listBackups } from '../admin/backups';
import { listAdminTenantOverview } from '../admin/overview';
import { listUsageMonth } from '../admin/platform-controls';
import { neutralizeCsvCell } from '../contacts/export';
import { getDb, type Db } from '../db/client';
import { getEnv } from '../env';
import { AppError } from '../errors';
import { emitEvent } from '../events';
import { consumeRateLimit, RATE_LIMITS } from '../security/rate-limit';
import { RateLimitedError } from '../errors';
import { withPlatform, type PlatformContext } from '../tenancy';
import { capStatus, llmCostCents, providerCostCents, type CapStatus } from '../usage/present';
import { platformHealth, type Health } from './health';

// SPEC-7-08 sections 5 and 10: the platform admin read side and suspend or resume. Every source is
// read on its own, so a source that fails shows as unknown on the card and never as zero (A3). The
// response is built from an allow-list of fields: business name, slug, counts, dates, ids. No contact
// data reaches these screens (A1).

type Options = { db?: Db; now?: Date };

export type PlatformTenantCard = {
  tenantId: string;
  slug: string;
  name: string;
  status: string;
  plan: string;
  modules: string[];
  health: Health;
  usage: {
    costCents: number | null;
    capCents: number | null;
    capStatus: CapStatus | null;
    llmCostCents: number | null;
    llmCapCents: number | null;
  };
  outbound: { killSwitch: boolean | null };
  hosts: { total: number | null; problem: number | null };
  lastGoodBackupAt: string | null;
  failedJobs24h: number | null;
  failedWebhooks24h: number | null;
  lastSnapshot: {
    takenAt: string;
    rows: number;
    approxBytes: number;
    storageBytes: number | null;
  } | null;
  offboardedAt: string | null;
  deletionDueOn: string | null;
  legalHoldAt: string | null;
};

/** The only keys a card may carry; a test checks every response against this list (A1). */
export const PLATFORM_CARD_KEYS = [
  'tenantId',
  'slug',
  'name',
  'status',
  'plan',
  'modules',
  'health',
  'usage',
  'outbound',
  'hosts',
  'lastGoodBackupAt',
  'failedJobs24h',
  'failedWebhooks24h',
  'lastSnapshot',
  'offboardedAt',
  'deletionDueOn',
  'legalHoldAt'
] as const satisfies readonly (keyof PlatformTenantCard)[];

export const platformFiltersSchema = z.object({
  status: z.enum(['onboarding', 'active', 'suspended', 'offboarded']).optional(),
  module: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,40}$/)
    .optional(),
  overCap: z.enum(['true', 'false']).optional(),
  health: z.enum(['green', 'amber', 'red', 'unknown']).optional()
});
export type PlatformFilters = z.infer<typeof platformFiltersSchema>;

type Signals = {
  offboardedAt: string | null;
  deletionDueOn: string | null;
  legalHoldAt: string | null;
  killSwitch: boolean;
  hostsTotal: number;
  hostsProblem: number;
  failedWebhooks24h: number;
  snapshot: PlatformTenantCard['lastSnapshot'];
};

/** Runs one source; any failure becomes null (unknown), never a zero. */
async function attempt<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch {
    return null;
  }
}

const iso = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString() : String(v);

async function readSignals(ctx: PlatformContext, db?: Db): Promise<Map<string, Signals>> {
  const rows = (await withPlatform(
    ctx,
    (tx) => tx.execute(sql`select * from platform_tenant_signals()`),
    { db }
  )) as unknown as Record<string, unknown>[];
  return new Map(
    rows.map((r) => [
      String(r.tenant_id),
      {
        offboardedAt: iso(r.offboarded_at),
        deletionDueOn: r.deletion_due_on == null ? null : String(r.deletion_due_on).slice(0, 10),
        legalHoldAt: iso(r.legal_hold_at),
        killSwitch: r.kill_switch === true,
        hostsTotal: Number(r.hosts_total),
        hostsProblem: Number(r.hosts_problem),
        failedWebhooks24h: Number(r.failed_webhooks_24h),
        snapshot:
          r.snapshot_at == null
            ? null
            : {
                takenAt: iso(r.snapshot_at)!,
                rows: Number(r.snapshot_rows),
                approxBytes: Number(r.snapshot_bytes),
                storageBytes: r.storage_bytes == null ? null : Number(r.storage_bytes)
              }
      }
    ])
  );
}

/** Failed jobs in the last 24 hours per tenant, from the job queue. Counts only, no payloads. */
async function readFailedJobs(ctx: PlatformContext, db?: Db): Promise<Map<string, number>> {
  const rows = (await withPlatform(
    ctx,
    (tx) =>
      tx.execute(sql`select data->>'tenantId' as tenant_id, count(*)::int as n from pgboss.job
        where state = 'failed' and completed_on > now() - interval '24 hours' and data ? 'tenantId'
        group by 1`),
    { db }
  )) as unknown as { tenant_id: string; n: number }[];
  return new Map(rows.map((r) => [r.tenant_id, Number(r.n)]));
}

async function readLastGoodBackup(ctx: PlatformContext, db?: Db): Promise<Date | 'none'> {
  const runs = await listBackups(ctx, { db });
  const good = runs
    .filter(
      (r) => r.status === 'ok' && (r.kind === 'nightly' || r.kind === 'manual') && r.finishedAt
    )
    .map((r) => new Date(r.finishedAt!))
    .sort((a, b) => b.getTime() - a.getTime());
  return good[0] ?? 'none';
}

export async function listPlatformTenants(
  ctx: PlatformContext,
  filters: PlatformFilters = {},
  opts: Options = {}
): Promise<PlatformTenantCard[]> {
  const { db } = opts;
  const now = opts.now ?? new Date();
  // The client list itself is required: without it there is nothing to show (the error state).
  const overview = await listAdminTenantOverview(ctx, { db, includeArchived: true });
  const [usage, signals, failedJobs, backup] = await Promise.all([
    attempt(() => listUsageMonth(ctx, undefined, { db })),
    attempt(() => readSignals(ctx, db)),
    attempt(() => readFailedJobs(ctx, db)),
    attempt(() => readLastGoodBackup(ctx, db))
  ]);
  const usageBy = new Map((usage?.rows ?? []).map((r) => [r.tenantId, r]));
  const llmDefault = getEnv().LLM_DEFAULT_MONTHLY_CAP_CENTS;

  const cards = overview.map((t): PlatformTenantCard => {
    const u = usage ? usageBy.get(t.tenantId) : undefined;
    const s = signals?.get(t.tenantId);
    const failed = failedJobs ? (failedJobs.get(t.tenantId) ?? 0) : null;
    // A usage table that loaded but has no row for this client means no usage yet this month.
    const spend = usage
      ? { costCents: u ? providerCostCents(u) : 0, capCents: u?.capCents ?? null }
      : null;
    const llm = usage
      ? { costCents: u ? llmCostCents(u) : 0, capCents: u?.llmCapCents ?? llmDefault }
      : null;
    const health = platformHealth({
      spend,
      llm,
      failedJobs24h: failed,
      lastGoodBackupAt: backup,
      hostsProblem: s ? s.hostsProblem : null,
      now
    });
    return {
      tenantId: t.tenantId,
      slug: t.slug,
      name: t.name,
      status: t.status,
      plan: t.plan,
      modules: t.modules,
      health,
      usage: {
        costCents: spend?.costCents ?? null,
        capCents: spend?.capCents ?? null,
        capStatus: usage ? (u ? capStatus(u) : spend?.capCents == null ? 'no_cap' : 'under') : null,
        llmCostCents: llm?.costCents ?? null,
        llmCapCents: llm?.capCents ?? null
      },
      outbound: { killSwitch: s ? s.killSwitch : null },
      hosts: { total: s ? s.hostsTotal : null, problem: s ? s.hostsProblem : null },
      lastGoodBackupAt: backup == null ? null : backup === 'none' ? null : backup.toISOString(),
      failedJobs24h: failed,
      failedWebhooks24h: s ? s.failedWebhooks24h : null,
      lastSnapshot: s ? s.snapshot : null,
      offboardedAt: s ? s.offboardedAt : null,
      deletionDueOn: s ? s.deletionDueOn : null,
      legalHoldAt: s ? s.legalHoldAt : null
    };
  });

  return cards.filter(
    (c) =>
      (!filters.status || c.status === filters.status) &&
      (!filters.module || c.modules.includes(filters.module)) &&
      (!filters.overCap ||
        (filters.overCap === 'true') ===
          (c.usage.capStatus === 'reached' || c.usage.capStatus === 'watch')) &&
      (!filters.health || c.health.tone === filters.health)
  );
}

export type PlatformHost = { hostname: string; status: string; isCanonical: boolean };

export type PlatformTenantDetail = PlatformTenantCard & { hostList: PlatformHost[] | null };

export async function getPlatformTenant(
  ctx: PlatformContext,
  tenantId: string,
  opts: Options = {}
): Promise<PlatformTenantDetail> {
  if (!z.uuid().safeParse(tenantId).success) throw new AppError('NOT_FOUND');
  const card = (await listPlatformTenants(ctx, {}, opts)).find((c) => c.tenantId === tenantId);
  if (!card) throw new AppError('NOT_FOUND');
  const hostList = await attempt(async () => {
    const rows = (await withPlatform(
      ctx,
      (tx) =>
        tx.execute(
          sql`select hostname, status, is_canonical from platform_tenant_hosts(${tenantId}::uuid)`
        ),
      { db: opts.db }
    )) as unknown as { hostname: string; status: string; is_canonical: boolean }[];
    return rows.map((r) => ({
      hostname: r.hostname,
      status: r.status,
      isCanonical: r.is_canonical === true
    }));
  });
  return { ...card, hostList };
}

export type StorageRow = {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  takenAt: string;
  table: string;
  rows: number;
  approxBytes: number;
  storageBytes: number | null;
};

const asOfSchema = z.iso.date();

export async function storageReport(
  ctx: PlatformContext,
  asOf: string | undefined,
  opts: Options = {}
): Promise<{ asOf: string | null; enabled: boolean; rows: StorageRow[] }> {
  const day = asOf ? asOfSchema.safeParse(asOf) : null;
  if (day && !day.success)
    throw new AppError('VALIDATION_FAILED', { fieldErrors: { asOf: ['date'] } });
  const rows = (await withPlatform(
    ctx,
    (tx) => tx.execute(sql`select * from platform_storage_report(${day?.data ?? null}::date)`),
    { db: opts.db }
  )) as unknown as Record<string, unknown>[];
  return {
    asOf: day?.data ?? null,
    enabled: getEnv().PLATFORM_SIZE_SNAPSHOT_ENABLED,
    rows: rows.map((r) => ({
      tenantId: String(r.tenant_id),
      tenantName: String(r.tenant_name),
      tenantSlug: String(r.tenant_slug),
      takenAt: iso(r.taken_at)!,
      table: String(r.table_name),
      rows: Number(r.row_count),
      approxBytes: Number(r.approx_bytes),
      storageBytes: r.storage_bytes == null ? null : Number(r.storage_bytes)
    }))
  };
}

export function storageCsv(rows: StorageRow[]): string {
  const header = [
    'tenant_name',
    'tenant_slug',
    'taken_at',
    'table',
    'rows',
    'approx_bytes',
    'storage_bytes'
  ];
  const lines = rows.map((r) =>
    [r.tenantName, r.tenantSlug, r.takenAt, r.table, r.rows, r.approxBytes, r.storageBytes]
      .map(neutralizeCsvCell)
      .join(',')
  );
  return [header.map(neutralizeCsvCell).join(','), ...lines].join('\n') + '\n';
}

/** The CSV export: rate limited per staff user (exportImportTenant) and audited (A13). */
export async function exportStorageCsv(ctx: PlatformContext, opts: Options = {}): Promise<string> {
  const db = opts.db ?? getDb();
  const hit = await consumeRateLimit(
    db,
    RATE_LIMITS.exportImportTenant,
    `platform-storage:${ctx.userId}`,
    opts.now
  );
  if (!hit.allowed) throw new RateLimitedError(hit.retryAfterSeconds);
  const report = await storageReport(ctx, undefined, { db });
  await withPlatform(
    ctx,
    (tx) =>
      tx.execute(
        sql`select platform_audit_export('platform.storage_export', ${report.rows.length}::int)`
      ),
    { db }
  );
  return storageCsv(report.rows);
}

const slugInput = z.string().trim().min(1).max(100);

/**
 * Suspend or resume one client after the typed slug matches (A6). Admin only; a VA gets FORBIDDEN
 * before anything runs (A14). Repeating either one returns the current status and changes nothing.
 */
export async function setTenantSuspended(
  ctx: PlatformContext,
  tenantId: string,
  typedSlug: string,
  suspend: boolean,
  opts: Options = {}
): Promise<{ status: string; changed: boolean }> {
  if (ctx.role !== 'admin') throw new AppError('FORBIDDEN');
  if (!z.uuid().safeParse(tenantId).success) throw new AppError('NOT_FOUND');
  const slug = slugInput.safeParse(typedSlug);
  if (!slug.success)
    throw new AppError('VALIDATION_FAILED', {
      message: 'Type the client slug to confirm.',
      fieldErrors: { slug: ['required'] }
    });
  try {
    return await withPlatform(
      ctx,
      async (tx) => {
        const [row] = (await tx.execute(
          sql`select status, changed from platform_set_suspended(${tenantId}::uuid, ${slug.data}, ${suspend})`
        )) as unknown as { status: string; changed: boolean }[];
        const out = { status: row!.status, changed: row!.changed === true };
        if (out.changed)
          await emitEvent(tx, {
            name: suspend ? 'tenant.suspended' : 'tenant.resumed',
            tenantId,
            actor: { type: 'user', id: ctx.userId },
            payload: { status: out.status }
          });
        return out;
      },
      { db: opts.db }
    );
  } catch (err) {
    const code =
      (err as { code?: string; cause?: { code?: string } }).cause?.code ??
      (err as { code?: string }).code;
    const message = String(
      (err as { cause?: { message?: string } }).cause?.message ?? (err as Error).message
    );
    if (code === 'P0002') throw new AppError('NOT_FOUND');
    if (code === '22023' && message.includes('slug'))
      throw new AppError('VALIDATION_FAILED', {
        message: 'The slug does not match this client.',
        fieldErrors: { slug: ['SLUG_MISMATCH'] }
      });
    if (code === '22023') throw new AppError('CONFLICT', { message: 'This client is offboarded.' });
    if (code === '42501') throw new AppError('FORBIDDEN');
    throw err;
  }
}
