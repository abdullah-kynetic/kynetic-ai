import { and, asc, eq, gte, inArray, isNotNull, lt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db, Tx } from '../db/client';
import { getWorkerDb } from '../db/client';
import {
  billingSubscriptions,
  rebillLines,
  rebillRules,
  rebillRuns,
  usageDaily
} from '../db/schema';
import { getEnv } from '../env';
import { AppError, ValidationError } from '../errors';
import { emitEvent } from '../events';
import { registerWorker, scheduleRecurring } from '../jobs';
import { listRetentionTenants } from '../schedules/fanout';
import { withTenant } from '../tenancy';
import type { BillingAdmin } from './kynetic-billing';
import { getPlatformBillingProvider, type PlatformBillingProvider } from './platform-provider';
import {
  billedMinor,
  describeRule,
  explainLine,
  formatMinor,
  METERS,
  microsToMinor,
  MODES,
  monthTotals,
  type Meter,
  type RebillRuleNumbers,
  type UsageDay
} from './rebill-math';

// SPEC-3-08. Usage rebilling, admin only (SECURITY F-99). Rules are typed per client and start inactive;
// activating one needs the admin's own click and the rule typed back. The month close (worker) builds a
// preview run per client with an active rule; nothing reaches Stripe until an admin in the portal types
// the total and approves. Approved runs are frozen by the database; later usage becomes an adjustment
// line on a later month. Periods are UTC calendar months (OQ-3-14).

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const rebillRuleSchema = z.strictObject({
  tenantId: z.uuid(),
  meter: z.enum(METERS),
  mode: z.enum(MODES),
  markupBps: z.number().int().min(0).max(100_000).nullable().optional(),
  unitPriceMicros: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  includedUnits: z.number().int().min(0).nullable().optional(),
  minimumChargeMinor: z.number().int().min(0).max(100_000_000).nullable().optional(),
  effectiveFrom: z.string().regex(DATE),
  effectiveTo: z.string().regex(DATE).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional()
});

const activateSchema = z.strictObject({ tenantId: z.uuid(), confirmText: z.string().max(300) });
const approveSchema = z.strictObject({
  tenantId: z.uuid(),
  confirmTotalMinor: z.number().int(),
  acknowledgeUnknown: z.boolean().optional()
});
const tenantOnly = z.strictObject({ tenantId: z.uuid() });

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const fields: Record<string, string[]> = {};
  for (const i of r.error.issues) (fields[String(i.path[0] ?? '_')] ??= []).push(i.message);
  throw new ValidationError(fields);
}

const adminCtx = (admin: BillingAdmin, tenantId: string) => ({
  tenantId,
  userId: admin.userId,
  role: 'admin' as const
});

const requireSession = (admin: BillingAdmin, what: string) => {
  if (admin.via !== 'session')
    throw new AppError('FORBIDDEN', { message: `Only an admin in the portal can ${what}.` });
};

const numbersOf = (r: {
  mode: string;
  markupBps: number | null;
  unitPriceMicros: number | null;
  includedUnits: number | null;
  minimumChargeMinor: number | null;
}): RebillRuleNumbers => ({
  mode: r.mode as RebillRuleNumbers['mode'],
  markupBps: r.markupBps,
  unitPriceMicros: r.unitPriceMicros,
  includedUnits: r.includedUnits,
  minimumChargeMinor: r.minimumChargeMinor
});

/** First day of the period and of the month after, as YYYY-MM-DD (UTC). */
export function periodBounds(period: string): { from: string; to: string } {
  if (!PERIOD.test(period)) throw new ValidationError({ period: ['invalid'] });
  const [y, m] = period.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { from: `${period}-01`, to: `${next}-01` };
}

/** The month before `now`, which the close on the 2nd bills. */
export function previousPeriod(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Creates an inactive rule. The MCP draft path may call this; it never activates anything.
 * SMS is pass-through only until `usage_daily` stores segments (SPEC-3-08-A9); LLM usage is stored only as
 * cost, so per-unit and allowance modes make no sense for it.
 */
export async function createRebillRule(
  admin: BillingAdmin,
  input: unknown,
  opts: { db?: Db } = {}
) {
  const r = parse(rebillRuleSchema, input);
  if (r.meter === 'sms' && r.mode !== 'pass_through')
    throw new ValidationError({ mode: ['sms_segments_missing'] });
  if (r.meter === 'llm' && (r.mode === 'per_unit' || r.mode === 'included_then_overage'))
    throw new ValidationError({ mode: ['llm_is_cost_only'] });
  if (r.mode === 'markup_pct' && r.markupBps == null)
    throw new ValidationError({ markupBps: ['required'] });
  if ((r.mode === 'per_unit' || r.mode === 'included_then_overage') && r.unitPriceMicros == null)
    throw new ValidationError({ unitPriceMicros: ['required'] });
  if (r.mode === 'included_then_overage' && r.includedUnits == null)
    throw new ValidationError({ includedUnits: ['required'] });
  if (r.effectiveTo && r.effectiveTo <= r.effectiveFrom)
    throw new ValidationError({ effectiveTo: ['before_start'] });
  return withTenant(
    adminCtx(admin, r.tenantId),
    async (tx) => {
      const [row] = await tx
        .insert(rebillRules)
        .values({
          tenantId: r.tenantId,
          meter: r.meter,
          mode: r.mode,
          markupBps: r.mode === 'markup_pct' ? (r.markupBps ?? null) : null,
          unitPriceMicros:
            r.mode === 'per_unit' || r.mode === 'included_then_overage'
              ? (r.unitPriceMicros ?? null)
              : null,
          includedUnits: r.mode === 'included_then_overage' ? (r.includedUnits ?? null) : null,
          minimumChargeMinor: r.minimumChargeMinor ?? null,
          effectiveFrom: r.effectiveFrom,
          effectiveTo: r.effectiveTo ?? null,
          note: r.note ?? null,
          createdBy: admin.userId
        })
        .returning();
      return { rule: row!, text: describeRule(r.meter, numbersOf(row!)) };
    },
    opts
  );
}

export async function listRebillRules(admin: BillingAdmin, input: unknown, opts: { db?: Db } = {}) {
  const { tenantId } = parse(tenantOnly, input);
  return withTenant(
    adminCtx(admin, tenantId),
    async (tx) => {
      const rows = await tx
        .select()
        .from(rebillRules)
        .orderBy(asc(rebillRules.meter), asc(rebillRules.effectiveFrom));
      return rows.map((r) => ({ ...r, text: describeRule(r.meter as Meter, numbersOf(r)) }));
    },
    opts
  );
}

/** Activates a rule. Session only, and the admin types the rule text back exactly. */
export async function activateRebillRule(
  admin: BillingAdmin,
  ruleId: string,
  input: unknown,
  opts: { db?: Db } = {}
) {
  requireSession(admin, 'turn on a usage rule');
  parse(z.uuid(), ruleId);
  const body = parse(activateSchema, input);
  return withTenant(
    adminCtx(admin, body.tenantId),
    async (tx) => {
      const [rule] = await tx
        .select()
        .from(rebillRules)
        .where(eq(rebillRules.id, ruleId))
        .for('update')
        .limit(1);
      if (!rule) throw new AppError('NOT_FOUND');
      if (rule.active) return { rule, changed: false };
      const text = describeRule(rule.meter as Meter, numbersOf(rule));
      if (body.confirmText.trim() !== text)
        throw new ValidationError({ confirmText: ['does_not_match'] });
      try {
        const [row] = await tx
          .update(rebillRules)
          .set({ active: true, activatedAt: new Date().toISOString(), activatedBy: admin.userId })
          .where(eq(rebillRules.id, ruleId))
          .returning();
        return { rule: row!, changed: true };
      } catch (e) {
        const c = e as { code?: string; cause?: { code?: string } };
        if (c.code === '23P01' || c.cause?.code === '23P01')
          throw new AppError('CONFLICT', {
            message: 'Another active rule covers this meter for those dates.'
          });
        throw e;
      }
    },
    opts
  );
}

type Line = {
  kind: 'usage' | 'adjustment';
  meter: Meter;
  adjustsPeriod: string | null;
  units: bigint;
  costMicros: bigint;
  billedMinor: bigint;
  ruleId: string | null;
  explanation: string;
};

async function readDays(tx: Tx, period: string): Promise<UsageDay[]> {
  const { from, to } = periodBounds(period);
  const rows = await tx
    .select()
    .from(usageDaily)
    .where(and(gte(usageDaily.day, from), lt(usageDaily.day, to)))
    .orderBy(asc(usageDaily.day));
  return rows.map((d) => ({
    day: d.day,
    callSeconds: d.callSeconds,
    callCostCents: d.callCostCents,
    smsCount: d.smsCount,
    emailCount: d.emailCount,
    messageCostCents: d.messageCostCents,
    llmCostMicros: d.llmCostMicros,
    costUnknown: d.costUnknown
  }));
}

async function activeRules(tx: Tx, period: string) {
  const { from, to } = periodBounds(period);
  return tx
    .select()
    .from(rebillRules)
    .where(
      and(
        eq(rebillRules.active, true),
        lt(rebillRules.effectiveFrom, to),
        sql`(${rebillRules.effectiveTo} is null or ${rebillRules.effectiveTo} > ${from})`
      )
    );
}

/** Usage lines for one period: one per meter with an active rule, known-cost days only. */
async function computeUsage(tx: Tx, period: string) {
  const rules = await activeRules(tx, period);
  const days = await readDays(tx, period);
  const unknownDays = days.filter((d) => d.costUnknown).map((d) => d.day);
  const known = days.filter((d) => !d.costUnknown);
  const lines: Line[] = [];
  for (const t of monthTotals(known)) {
    // One rule per meter per month: the latest-starting active rule that overlaps the month.
    const rule = rules
      .filter((r) => r.meter === t.meter)
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
    if (!rule) continue;
    const nums = numbersOf(rule);
    const billed = billedMinor(nums, t.units, t.costMicros);
    lines.push({
      kind: 'usage',
      meter: t.meter,
      adjustsPeriod: null,
      units: t.units,
      costMicros: t.costMicros,
      billedMinor: billed,
      ruleId: rule.id,
      explanation: explainLine(t.meter, t.units, t.costMicros, billed, describeRule(t.meter, nums))
    });
  }
  return { lines, unknownDays, hasRules: rules.length > 0 };
}

/**
 * For each earlier approved or invoiced month (up to 12 back), recompute it from today's usage rows and
 * add the difference to this month as an adjustment line. The approved run itself is never edited.
 */
async function computeAdjustments(tx: Tx, period: string, runId: string): Promise<Line[]> {
  const earlier = await tx
    .select({ id: rebillRuns.id, period: rebillRuns.period })
    .from(rebillRuns)
    .where(
      and(
        inArray(rebillRuns.status, ['approved', 'invoiced']),
        lt(rebillRuns.period, period),
        gte(rebillRuns.period, `${Number(period.slice(0, 4)) - 1}${period.slice(4)}`)
      )
    );
  const out: Line[] = [];
  for (const run of earlier) {
    const now = await computeUsage(tx, run.period);
    const billedSoFar = await tx.execute<{ meter: string; billed: string }>(sql`
      select meter, coalesce(sum(billed_minor), 0)::text as billed from rebill_lines
      where (run_id = ${run.id} and kind = 'usage')
         or (kind = 'adjustment' and adjusts_period = ${run.period} and run_id <> ${runId}
             and run_id in (select id from rebill_runs where status in ('approved','invoiced')))
      group by meter`);
    const prior = new Map(billedSoFar.map((r) => [r.meter, BigInt(r.billed)]));
    for (const l of now.lines) {
      const diff = l.billedMinor - (prior.get(l.meter) ?? BigInt(0));
      if (diff === BigInt(0)) continue;
      out.push({
        ...l,
        kind: 'adjustment',
        adjustsPeriod: run.period,
        billedMinor: diff,
        explanation:
          `Correction for ${run.period}: usage changed after it was approved. ${l.explanation}. Already billed ${formatMinor(prior.get(l.meter) ?? BigInt(0))}, difference ${formatMinor(diff)}`.slice(
            0,
            500
          )
      });
    }
  }
  return out;
}

export type CloseDeps = { db?: Db; enabled?: boolean; now?: Date };

/**
 * The month close (queue `rebill.close`, the 2nd at 04:00 UTC). For every client with an active rule it
 * builds or recalculates the preview for `period`. Idempotent on (tenant, period); approved runs are
 * never touched. Returns the number of previews written.
 */
export async function runRebillClose(
  input: { period?: string },
  deps: CloseDeps = {}
): Promise<{ previews: number; skippedFrozen: number }> {
  const enabled = deps.enabled ?? getEnv().USAGE_REBILL_ENABLED;
  if (!enabled) return { previews: 0, skippedFrozen: 0 };
  const period = input.period ?? previousPeriod(deps.now ?? new Date());
  periodBounds(period);
  const db = deps.db ?? getWorkerDb();
  let previews = 0;
  let skippedFrozen = 0;
  for (const t of await listRetentionTenants({ db })) {
    const r = await withTenant(
      { tenantId: t.tenantId, role: 'system' },
      (tx) => buildPreview(tx, t.tenantId, period),
      { db }
    );
    if (r === 'written') previews++;
    if (r === 'frozen') skippedFrozen++;
  }
  return { previews, skippedFrozen };
}

async function buildPreview(
  tx: Tx,
  tenantId: string,
  period: string
): Promise<'written' | 'frozen' | 'none'> {
  const usage = await computeUsage(tx, period);
  const [existing] = await tx
    .select()
    .from(rebillRuns)
    .where(eq(rebillRuns.period, period))
    .for('update')
    .limit(1);
  if (existing && existing.status !== 'preview') return 'frozen';
  if (!usage.hasRules && !existing) return 'none';

  const [run] = existing
    ? [existing]
    : await tx.insert(rebillRuns).values({ tenantId, period }).returning();
  const adjustments = await computeAdjustments(tx, period, run!.id);
  const lines = [...usage.lines, ...adjustments];
  await tx.delete(rebillLines).where(eq(rebillLines.runId, run!.id));
  if (lines.length)
    await tx.insert(rebillLines).values(
      lines.map((l) => ({
        tenantId,
        runId: run!.id,
        kind: l.kind,
        meter: l.meter,
        adjustsPeriod: l.adjustsPeriod,
        units: Number(l.units),
        costMicros: Number(l.costMicros),
        billedMinor: Number(l.billedMinor),
        ruleId: l.ruleId,
        explanation: l.explanation
      }))
    );
  const total = lines.reduce((s, l) => s + l.billedMinor, BigInt(0));
  const cost = usage.lines.reduce((s, l) => s + l.costMicros, BigInt(0));
  const changed =
    !existing ||
    existing.totalMinor !== Number(total) ||
    existing.unknownCostDays.join() !== usage.unknownDays.join();
  await tx
    .update(rebillRuns)
    .set({
      totalMinor: Number(total),
      costTotalMinor: Number(microsToMinor(cost)),
      hasUnknownCost: usage.unknownDays.length > 0,
      unknownCostDays: usage.unknownDays,
      // A recalculated preview needs a fresh acknowledgement of whatever days are unknown now.
      acknowledgedUnknown: false,
      updatedAt: new Date().toISOString()
    })
    .where(eq(rebillRuns.id, run!.id));
  if (changed)
    await emitEvent(tx, {
      name: 'rebill.preview_ready',
      tenantId,
      actor: { type: 'system' },
      payload: { runId: run!.id, period, totalMinor: Number(total) }
    });
  return 'written';
}

/** Runs with their lines for one client, newest first. */
export async function getRebillRuns(admin: BillingAdmin, input: unknown, opts: { db?: Db } = {}) {
  const q = parse(
    z.strictObject({ tenantId: z.uuid(), period: z.string().regex(PERIOD).optional() }),
    input
  );
  return withTenant(
    adminCtx(admin, q.tenantId),
    async (tx) => {
      const runs = await tx
        .select()
        .from(rebillRuns)
        .where(q.period ? eq(rebillRuns.period, q.period) : undefined)
        .orderBy(sql`${rebillRuns.period} desc`);
      if (!runs.length) return [];
      const lines = await tx
        .select()
        .from(rebillLines)
        .where(
          inArray(
            rebillLines.runId,
            runs.map((r) => r.id)
          )
        )
        .orderBy(asc(rebillLines.kind), asc(rebillLines.meter));
      return runs.map((r) => ({ ...r, lines: lines.filter((l) => l.runId === r.id) }));
    },
    opts
  );
}

export type ApproveDeps = {
  db?: Db;
  provider?: PlatformBillingProvider;
  env?: {
    USAGE_REBILL_ENABLED: boolean;
    PROVIDER_MODE: 'live' | 'stub';
    STRIPE_SECRET_KEY?: string;
  };
};

/**
 * Approves a preview and puts its lines on the client's Stripe customer as invoice items (test mode).
 * Session only; the typed total must equal the run total; unknown-cost days need an acknowledgement and
 * are not billed. Idempotent: a second call resumes a run that is approved but not yet invoiced, and every
 * Stripe item carries the key `rebill-<run>-<line>`.
 */
export async function approveRebillRun(
  admin: BillingAdmin,
  runId: string,
  input: unknown,
  deps: ApproveDeps = {}
): Promise<{ status: 'invoiced'; itemIds: string[]; resumed: boolean }> {
  requireSession(admin, 'approve usage billing');
  parse(z.uuid(), runId);
  const body = parse(approveSchema, input);
  const env = deps.env ?? getEnv();
  if (!env.USAGE_REBILL_ENABLED)
    throw new AppError('FORBIDDEN', { message: 'Usage billing is off.' });
  const ctx = adminCtx(admin, body.tenantId);
  const run = <T>(fn: (tx: Tx) => Promise<T>) => withTenant(ctx, fn, { db: deps.db });

  const { approved, lines, customerId, resumed } = await run(async (tx) => {
    const [r] = await tx
      .select()
      .from(rebillRuns)
      .where(eq(rebillRuns.id, runId))
      .for('update')
      .limit(1);
    if (!r) throw new AppError('NOT_FOUND');
    if (r.status === 'invoiced' || r.status === 'skipped' || r.status === 'void')
      throw new AppError('CONFLICT', { message: `This month is already ${r.status}.` });
    if (body.confirmTotalMinor !== r.totalMinor)
      throw new ValidationError({ confirmTotalMinor: ['does_not_match'] });
    if (r.hasUnknownCost && !body.acknowledgeUnknown && !r.acknowledgedUnknown)
      throw new ValidationError({ acknowledgeUnknown: ['unknown_cost_days'] });
    const [sub] = await tx
      .select({ customer: billingSubscriptions.stripeCustomerId })
      .from(billingSubscriptions)
      .where(
        and(
          ne(billingSubscriptions.state, 'canceled'),
          isNotNull(billingSubscriptions.stripeCustomerId)
        )
      )
      .orderBy(sql`${billingSubscriptions.createdAt} desc`)
      .limit(1);
    if (!sub?.customer)
      throw new AppError('CONFLICT', { message: 'This client has no Stripe customer yet.' });
    const wasApproved = r.status === 'approved';
    let row = r;
    if (!wasApproved) {
      if (r.hasUnknownCost)
        await tx
          .update(rebillRuns)
          .set({ acknowledgedUnknown: true })
          .where(eq(rebillRuns.id, runId));
      [row] = await tx
        .update(rebillRuns)
        .set({
          status: 'approved',
          approvedBy: admin.userId,
          approvedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        })
        .where(eq(rebillRuns.id, runId))
        .returning();
      await emitEvent(tx, {
        name: 'rebill.approved',
        tenantId: body.tenantId,
        actor: { type: 'user', id: admin.userId },
        payload: { runId, period: r.period, totalMinor: r.totalMinor }
      });
    }
    const ls = await tx
      .select()
      .from(rebillLines)
      .where(eq(rebillLines.runId, runId))
      .orderBy(asc(rebillLines.kind), asc(rebillLines.meter));
    return { approved: row!, lines: ls, customerId: sub.customer, resumed: wasApproved };
  });

  // Stripe, outside any transaction. A failure leaves the run approved; approving again resumes.
  const provider = deps.provider ?? getPlatformBillingProvider(env);
  const itemIds: string[] = [];
  for (const l of lines) {
    if (l.billedMinor === 0) continue;
    const label = l.kind === 'adjustment' ? `Usage correction ${l.adjustsPeriod}` : 'Usage';
    const item = await provider.createInvoiceItem(
      {
        customerId,
        amountMinor: l.billedMinor,
        description: `${label} ${approved.period} (UTC month), ${l.meter}: ${l.explanation}`.slice(
          0,
          500
        ),
        runId,
        meter: l.meter
      },
      `rebill-${runId}-${l.id}`
    );
    itemIds.push(item.id);
  }
  await run(async (tx) => {
    await tx
      .update(rebillRuns)
      .set({
        status: 'invoiced',
        stripeInvoiceItemIds: itemIds,
        invoicedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      })
      .where(and(eq(rebillRuns.id, runId), eq(rebillRuns.status, 'approved')));
    await emitEvent(tx, {
      name: 'rebill.invoiced',
      tenantId: body.tenantId,
      actor: { type: 'user', id: admin.userId },
      payload: { runId, period: approved.period, items: itemIds.length }
    });
  });
  return { status: 'invoiced', itemIds, resumed };
}

/** Skips a preview month: nothing is billed for it. */
export async function skipRebillRun(
  admin: BillingAdmin,
  runId: string,
  input: unknown,
  opts: { db?: Db } = {}
) {
  parse(z.uuid(), runId);
  const { tenantId } = parse(tenantOnly, input);
  return withTenant(
    adminCtx(admin, tenantId),
    async (tx) => {
      const [r] = await tx
        .update(rebillRuns)
        .set({ status: 'skipped', updatedAt: new Date().toISOString() })
        .where(and(eq(rebillRuns.id, runId), eq(rebillRuns.status, 'preview')))
        .returning();
      if (!r) throw new AppError('CONFLICT', { message: 'Only a preview month can be skipped.' });
      return r;
    },
    opts
  );
}

/**
 * Cost report for one client and month: units, our cost and, where a rule is active, the billed amount
 * and margin. Read only; nothing is written.
 */
export async function getUsageCostReport(
  admin: BillingAdmin,
  input: unknown,
  opts: { db?: Db } = {}
) {
  const q = parse(z.strictObject({ tenantId: z.uuid(), period: z.string().regex(PERIOD) }), input);
  return withTenant(
    adminCtx(admin, q.tenantId),
    async (tx) => {
      const days = await readDays(tx, q.period);
      const usage = await computeUsage(tx, q.period);
      return {
        period: q.period,
        unknownCostDays: usage.unknownDays,
        meters: monthTotals(days.filter((d) => !d.costUnknown)).map((t) => {
          const line = usage.lines.find((l) => l.meter === t.meter);
          const cost = Number(microsToMinor(t.costMicros));
          return {
            meter: t.meter,
            units: Number(t.units),
            costMinor: cost,
            billedMinor: line ? Number(line.billedMinor) : null,
            marginMinor: line ? Number(line.billedMinor) - cost : null
          };
        })
      };
    },
    opts
  );
}

/** Queue `rebill.close`: the 2nd of each month at 04:00 UTC, for the month before. */
export const REBILL_CLOSE_CRON = '0 4 2 * *';

export async function registerRebillWorker(): Promise<void> {
  await registerWorker<{ period?: string }>('rebill.close', async (job) => {
    await runRebillClose({ period: job.period });
  });
}

export async function scheduleRebillClose(): Promise<void> {
  await scheduleRecurring('worker', 'rebill.close', REBILL_CLOSE_CRON, {}, 'rebill-close-monthly');
}
