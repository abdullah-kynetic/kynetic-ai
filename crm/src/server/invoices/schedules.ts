import { and, asc, eq, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import type { Db, Tx } from '../db/client';
import {
  paymentSchedules,
  pipelineStages,
  quotes,
  scheduleMilestones,
  invoices
} from '../db/schema';
import { AppError, ValidationError } from '../errors';
import { emitEvent, subscribe } from '../events';
import { requireModule } from '../modules';
import { notify } from '../notifications';
import { dateInZone } from '../quotes/dates';
import { withTenant, type TenantContextInput } from '../tenancy';
import { moduleConfig } from './config';
import { actorOf, assertOwnerSession, createInvoiceDraftTx } from './service';

// SPEC-3-06. A schedule turns an accepted job into a deposit and milestone payments. This module only
// creates DRAFT invoices and internal notices. It never sends anything to a customer: the owner reviews
// each draft and clicks send (invoices/send.ts). That separation is guarded by tests/guards/no-auto-send.

type Deps = { db?: Db; now?: Date };

export const TRIGGER_KINDS = ['on_accept', 'on_stage', 'on_date', 'manual'] as const;

/** Percent to whole cents. The rounding remainder goes to the last milestone, so the parts sum exactly. */
export function splitByPercent(totalMinor: number, percents: number[]): number[] {
  if (percents.length === 0) return [];
  const bps = percents.map((p) => Math.round(p * 100));
  if (bps.some((b) => b <= 0) || bps.reduce((a, b) => a + b, 0) !== 10_000) {
    throw new ValidationError({ percents: ['must_sum_to_100'] });
  }
  const out = bps.map((b) => Number((BigInt(totalMinor) * BigInt(b)) / BigInt(10_000)));
  const head = out.slice(0, -1).reduce((a, b) => a + b, 0);
  out[out.length - 1] = totalMinor - head;
  return out;
}

const milestoneInput = z
  .object({
    label: z.string().trim().min(1).max(120),
    amountMinor: z.number().int().positive().optional(),
    percent: z.number().positive().max(100).optional(),
    triggerKind: z.enum(TRIGGER_KINDS),
    triggerStageId: z.uuid().nullish(),
    dueOn: z.iso.date().nullish()
  })
  .refine((m) => (m.amountMinor === undefined) !== (m.percent === undefined), {
    message: 'give an amount or a percent'
  })
  .refine((m) => m.triggerKind !== 'on_stage' || !!m.triggerStageId, { message: 'stage required' })
  .refine((m) => m.triggerKind !== 'on_date' || !!m.dueOn, { message: 'date required' });

export const scheduleInputSchema = z.object({
  quoteId: z.uuid().nullish(),
  dealId: z.uuid().nullish(),
  contactId: z.uuid().nullish(),
  /** Defaults to the quote total. Needed when there is no quote. */
  totalMinor: z.number().int().positive().optional(),
  milestones: z.array(milestoneInput).min(1).max(20)
});
export type ScheduleInput = z.input<typeof scheduleInputSchema>;

type MilestoneRow = typeof scheduleMilestones.$inferSelect;

export async function loadSchedule(tx: Tx, id: string) {
  const [schedule] = await tx
    .select()
    .from(paymentSchedules)
    .where(eq(paymentSchedules.id, id))
    .limit(1);
  if (!schedule) throw new AppError('NOT_FOUND');
  const rows = await tx
    .select()
    .from(scheduleMilestones)
    .where(eq(scheduleMilestones.scheduleId, id))
    .orderBy(asc(scheduleMilestones.position));
  const milestones = rows.map((m) => ({
    ...m,
    // A stage that was deleted from the pipeline leaves the trigger empty: flag it, never throw.
    triggerStageMissing: m.triggerKind === 'on_stage' && !m.triggerStageId
  }));
  const sum = rows.filter((m) => m.status !== 'canceled').reduce((s, m) => s + m.amountMinor, 0);
  return {
    schedule,
    milestones,
    milestonesTotalMinor: sum,
    sumMatches: sum === schedule.totalMinor
  };
}
export type ScheduleDetail = Awaited<ReturnType<typeof loadSchedule>>;

async function checkStages(tx: Tx, ids: (string | null | undefined)[]) {
  for (const id of ids) {
    if (!id) continue;
    const [s] = await tx
      .select({ id: pipelineStages.id })
      .from(pipelineStages)
      .where(eq(pipelineStages.id, id))
      .limit(1);
    if (!s) throw new ValidationError({ triggerStageId: ['unknown_stage'] });
  }
}

export async function createSchedule(
  ctx: TenantContextInput,
  input: ScheduleInput,
  deps: Deps = {}
) {
  const body = scheduleInputSchema.parse(input);
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      let total = body.totalMinor;
      let contactId = body.contactId ?? null;
      let dealId = body.dealId ?? null;
      if (body.quoteId) {
        const [q] = await tx.select().from(quotes).where(eq(quotes.id, body.quoteId)).limit(1);
        if (!q || q.status === 'void') throw new AppError('NOT_FOUND');
        total = q.totalMinor;
        contactId ??= q.contactId;
        dealId ??= q.dealId;
      }
      if (!total) throw new ValidationError({ totalMinor: ['required'] });
      const amounts = resolveAmounts(total, body.milestones);
      if (amounts.reduce((a, b) => a + b, 0) !== total) {
        throw new ValidationError({ milestones: ['sum_mismatch'] });
      }
      await checkStages(
        tx,
        body.milestones.map((m) => m.triggerStageId)
      );
      const [row] = await tx
        .insert(paymentSchedules)
        .values({
          tenantId: sql`app_tenant_id()` as unknown as string,
          quoteId: body.quoteId ?? null,
          dealId,
          contactId,
          totalMinor: total,
          createdBy: ctx.userId ?? null
        })
        .returning();
      await tx.insert(scheduleMilestones).values(
        body.milestones.map((m, i) => ({
          tenantId: row!.tenantId,
          scheduleId: row!.id,
          position: i,
          label: m.label,
          amountMinor: amounts[i]!,
          triggerKind: m.triggerKind,
          triggerStageId: m.triggerStageId ?? null,
          dueOn: m.dueOn ?? null
        }))
      );
      await audit(tx, { action: 'schedule.create', entity: 'payment_schedule', entityId: row!.id });
      await emitEvent(tx, {
        name: 'schedule.created',
        tenantId: row!.tenantId,
        actor: actorOf(ctx),
        payload: { scheduleId: row!.id }
      });
      return loadSchedule(tx, row!.id);
    },
    { db: deps.db }
  );
}

function resolveAmounts(total: number, ms: z.output<typeof milestoneInput>[]): number[] {
  const percents = ms.filter((m) => m.percent !== undefined);
  if (percents.length === ms.length)
    return splitByPercent(
      total,
      ms.map((m) => m.percent!)
    );
  if (percents.length > 0) throw new ValidationError({ milestones: ['mix_of_percent_and_amount'] });
  return ms.map((m) => m.amountMinor!);
}

/** Replaces the milestones of a draft schedule. The sum may be off while editing; activation checks it. */
export async function updateDraftSchedule(
  ctx: TenantContextInput,
  id: string,
  milestones: ScheduleInput['milestones'],
  deps: Deps = {}
) {
  const parsed = z.array(milestoneInput).min(1).max(20).parse(milestones);
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      const cur = await loadSchedule(tx, id);
      if (cur.schedule.status !== 'draft') {
        throw new AppError('CONFLICT', { message: 'Only a draft schedule can be replaced.' });
      }
      const amounts = resolveAmounts(cur.schedule.totalMinor, parsed);
      await checkStages(
        tx,
        parsed.map((m) => m.triggerStageId)
      );
      await tx.delete(scheduleMilestones).where(eq(scheduleMilestones.scheduleId, id));
      await tx.insert(scheduleMilestones).values(
        parsed.map((m, i) => ({
          tenantId: cur.schedule.tenantId,
          scheduleId: id,
          position: i,
          label: m.label,
          amountMinor: amounts[i]!,
          triggerKind: m.triggerKind,
          triggerStageId: m.triggerStageId ?? null,
          dueOn: m.dueOn ?? null
        }))
      );
      await audit(tx, { action: 'schedule.update', entity: 'payment_schedule', entityId: id });
      return loadSchedule(tx, id);
    },
    { db: deps.db }
  );
}

/** Edits one pending milestone. A milestone with an issued invoice is refused (also by the database). */
export async function updateMilestone(
  ctx: TenantContextInput,
  scheduleId: string,
  milestoneId: string,
  patch: {
    label?: string;
    amountMinor?: number;
    dueOn?: string | null;
    triggerStageId?: string | null;
  },
  deps: Deps = {}
) {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      const cur = await loadSchedule(tx, scheduleId);
      const m = cur.milestones.find((x) => x.id === milestoneId);
      if (!m) throw new AppError('NOT_FOUND');
      if (m.status !== 'pending') {
        throw new AppError('CONFLICT', { message: 'This milestone already has an invoice.' });
      }
      await checkStages(tx, [patch.triggerStageId]);
      await tx
        .update(scheduleMilestones)
        .set({
          label: patch.label ?? m.label,
          amountMinor: patch.amountMinor ?? m.amountMinor,
          dueOn: patch.dueOn === undefined ? m.dueOn : patch.dueOn,
          triggerStageId:
            patch.triggerStageId === undefined ? m.triggerStageId : patch.triggerStageId
        })
        .where(eq(scheduleMilestones.id, milestoneId));
      const after = await loadSchedule(tx, scheduleId);
      if (cur.schedule.status !== 'draft' && !after.sumMatches) {
        throw new ValidationError({ milestones: ['sum_mismatch'] });
      }
      return after;
    },
    { db: deps.db }
  );
}

export async function getSchedule(ctx: TenantContextInput, id: string, deps: Deps = {}) {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      return loadSchedule(tx, id);
    },
    { db: deps.db }
  );
}

export async function listSchedules(ctx: TenantContextInput, deps: Deps = {}) {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      return tx.select().from(paymentSchedules).orderBy(paymentSchedules.createdAt).limit(200);
    },
    { db: deps.db }
  );
}

/** Freezes the sum. The quote, when there is one, must be accepted first. */
export async function activateSchedule(ctx: TenantContextInput, id: string, deps: Deps = {}) {
  assertOwnerSession(ctx);
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      const cur = await loadSchedule(tx, id);
      if (cur.schedule.status !== 'draft') throw new AppError('CONFLICT');
      if (!cur.sumMatches) {
        throw new ValidationError({
          milestones: [`sum_mismatch:${cur.milestonesTotalMinor}:${cur.schedule.totalMinor}`]
        });
      }
      if (cur.schedule.quoteId) {
        const [q] = await tx
          .select()
          .from(quotes)
          .where(eq(quotes.id, cur.schedule.quoteId))
          .limit(1);
        if (q?.status !== 'accepted') {
          throw new AppError('CONFLICT', { message: 'The quote has not been accepted yet.' });
        }
        if (q.totalMinor !== cur.schedule.totalMinor) {
          throw new AppError('CONFLICT', {
            message: 'The quote total changed. Create a new schedule.'
          });
        }
      }
      await tx
        .update(paymentSchedules)
        .set({ status: 'active', updatedAt: sql`now()` })
        .where(eq(paymentSchedules.id, id));
      await audit(tx, { action: 'schedule.activate', entity: 'payment_schedule', entityId: id });
      await emitEvent(tx, {
        name: 'schedule.activated',
        tenantId: cur.schedule.tenantId,
        actor: actorOf(ctx),
        payload: { scheduleId: id }
      });
      if (cur.schedule.quoteId) await draftOnAcceptMilestonesTx(tx, cur.schedule.quoteId);
      return loadSchedule(tx, id);
    },
    { db: deps.db }
  );
}

/**
 * pending -> due, plus one draft invoice when the tenant's `schedules.auto_draft` is not off. Idempotent:
 * a second call (a duplicate event, a second click) finds the milestone no longer pending and does nothing.
 */
export async function makeDueTx(tx: Tx, milestoneId: string): Promise<'made_due' | 'noop'> {
  const [m] = await tx
    .update(scheduleMilestones)
    .set({ status: 'due', becameDueAt: sql`now()` })
    .where(and(eq(scheduleMilestones.id, milestoneId), eq(scheduleMilestones.status, 'pending')))
    .returning();
  if (!m) return 'noop';
  const [schedule] = await tx
    .select()
    .from(paymentSchedules)
    .where(eq(paymentSchedules.id, m.scheduleId))
    .limit(1);
  if (!schedule || schedule.status !== 'active') {
    await tx
      .update(scheduleMilestones)
      .set({ status: 'pending', becameDueAt: null })
      .where(eq(scheduleMilestones.id, m.id));
    return 'noop';
  }
  const cfg = await moduleConfig(tx, 'invoices');
  let invoiceId: string | null = null;
  if (cfg.schedules_auto_draft !== false) {
    const [existing] = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(eq(invoices.scheduleMilestoneId, m.id))
      .limit(1);
    if (existing) {
      invoiceId = existing.id;
    } else {
      const detail = await createInvoiceDraftTx(
        tx,
        {
          quoteId: schedule.quoteId,
          contactId: schedule.contactId,
          dealId: schedule.dealId,
          scheduleMilestoneId: m.id,
          kind: m.triggerKind === 'on_accept' ? 'deposit' : 'milestone',
          taxRateBps: 0,
          lines: [{ description: m.label, quantity: 1, unitPriceMinor: m.amountMinor }]
        },
        { actor: { type: 'system' } }
      );
      invoiceId = detail.invoice.id;
    }
    await tx.update(scheduleMilestones).set({ invoiceId }).where(eq(scheduleMilestones.id, m.id));
  }
  await notify(tx, {
    type: 'action_needed',
    title: `Payment due: ${m.label}`,
    body: invoiceId
      ? 'A draft invoice is ready. Review it and send it when you are ready.'
      : 'This milestone is due. Create the invoice when you are ready.',
    link: invoiceId ? `/dashboard/invoices/${invoiceId}` : `/dashboard/schedules/${m.scheduleId}`
  });
  await emitEvent(tx, {
    name: 'schedule.milestone_due',
    tenantId: m.tenantId,
    actor: { type: 'system' },
    payload: { scheduleId: m.scheduleId, milestoneId: m.id, invoiceId }
  });
  return 'made_due';
}

/** Quote accepted: the on-accept milestones of an active schedule become due drafts. Returns how many. */
export async function draftOnAcceptMilestonesTx(tx: Tx, quoteId: string): Promise<number> {
  const rows = await tx
    .select({ id: scheduleMilestones.id })
    .from(scheduleMilestones)
    .innerJoin(paymentSchedules, eq(paymentSchedules.id, scheduleMilestones.scheduleId))
    .where(
      and(
        eq(paymentSchedules.quoteId, quoteId),
        eq(paymentSchedules.status, 'active'),
        eq(scheduleMilestones.triggerKind, 'on_accept'),
        eq(scheduleMilestones.status, 'pending')
      )
    );
  let n = 0;
  for (const r of rows) if ((await makeDueTx(tx, r.id)) === 'made_due') n += 1;
  return n;
}

export async function markMilestoneDue(
  ctx: TenantContextInput,
  scheduleId: string,
  milestoneId: string,
  deps: Deps = {}
) {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      const cur = await loadSchedule(tx, scheduleId);
      if (!cur.milestones.some((m) => m.id === milestoneId)) throw new AppError('NOT_FOUND');
      await makeDueTx(tx, milestoneId);
      return loadSchedule(tx, scheduleId);
    },
    { db: deps.db }
  );
}

/** The owner cancels. Open invoices are listed, not voided: the owner decides about each. */
export async function cancelSchedule(ctx: TenantContextInput, id: string, deps: Deps = {}) {
  assertOwnerSession(ctx);
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      const cur = await loadSchedule(tx, id);
      if (cur.schedule.status === 'canceled' || cur.schedule.status === 'completed') {
        throw new AppError('CONFLICT');
      }
      await tx
        .update(scheduleMilestones)
        .set({ status: 'canceled' })
        .where(
          and(
            eq(scheduleMilestones.scheduleId, id),
            sql`${scheduleMilestones.status} in ('pending','due')`
          )
        );
      await tx
        .update(paymentSchedules)
        .set({ status: 'canceled', updatedAt: sql`now()` })
        .where(eq(paymentSchedules.id, id));
      const open = cur.milestones
        .filter((m) => m.status === 'invoiced' || m.status === 'due')
        .map((m) => m.invoiceId)
        .filter(Boolean) as string[];
      await audit(tx, { action: 'schedule.cancel', entity: 'payment_schedule', entityId: id });
      await emitEvent(tx, {
        name: 'schedule.canceled',
        tenantId: cur.schedule.tenantId,
        actor: actorOf(ctx),
        payload: { scheduleId: id }
      });
      return { ...(await loadSchedule(tx, id)), openInvoiceIds: open };
    },
    { db: deps.db }
  );
}

/** Stage change on a deal: pending milestones triggered by that stage become due. Never throws on a flagged one. */
export async function onDealStageChangedTx(
  tx: Tx,
  dealId: string,
  toStageId: string
): Promise<number> {
  const rows = await tx
    .select({ id: scheduleMilestones.id })
    .from(scheduleMilestones)
    .innerJoin(paymentSchedules, eq(paymentSchedules.id, scheduleMilestones.scheduleId))
    .leftJoin(quotes, eq(quotes.id, paymentSchedules.quoteId))
    .where(
      and(
        eq(paymentSchedules.status, 'active'),
        eq(scheduleMilestones.triggerKind, 'on_stage'),
        eq(scheduleMilestones.status, 'pending'),
        eq(scheduleMilestones.triggerStageId, toStageId),
        sql`(${paymentSchedules.dealId} = ${dealId} or ${quotes.dealId} = ${dealId})`
      )
    );
  let n = 0;
  for (const r of rows) if ((await makeDueTx(tx, r.id)) === 'made_due') n += 1;
  return n;
}

/** Subscriber on `deal.stage_changed` (registered by the worker). Idempotent, drafts only. */
export function registerScheduleSubscribers(): void {
  subscribe(
    'deal.stage_changed',
    'schedule-milestone-on-stage',
    async (env) => {
      const { dealId, toStageId } = env.payload;
      if (typeof dealId !== 'string' || typeof toStageId !== 'string') return;
      await withTenant({ tenantId: env.tenantId, role: 'system' }, (tx) =>
        onDealStageChangedTx(tx, dealId, toStageId)
      );
    },
    { module: 'invoices' }
  );
}

/** Daily job body for one tenant (queue `schedule.date_triggers`): date-triggered milestones come due once. */
export async function runDateTriggers(tenantId: string, deps: Deps = {}): Promise<number> {
  const now = deps.now ?? new Date();
  return withTenant(
    { tenantId, role: 'system' },
    async (tx) => {
      const [t] = (await tx.execute(
        sql`select timezone from tenants where id = app_tenant_id()`
      )) as unknown as { timezone: string }[];
      const today = dateInZone(now, t?.timezone ?? 'UTC');
      const rows = await tx
        .select({ id: scheduleMilestones.id })
        .from(scheduleMilestones)
        .innerJoin(paymentSchedules, eq(paymentSchedules.id, scheduleMilestones.scheduleId))
        .where(
          and(
            eq(paymentSchedules.status, 'active'),
            eq(scheduleMilestones.triggerKind, 'on_date'),
            eq(scheduleMilestones.status, 'pending'),
            lte(scheduleMilestones.dueOn, today)
          )
        );
      let n = 0;
      for (const r of rows) if ((await makeDueTx(tx, r.id)) === 'made_due') n += 1;
      return n;
    },
    { db: deps.db }
  );
}

export type { MilestoneRow };
