import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import type { Db, Tx } from '../db/client';
import {
  collectionActions,
  collectionCases,
  collectionPolicies,
  contacts,
  invoices,
  tenants
} from '../db/schema';
import { AppError, ValidationError } from '../errors';
import { emitEvent } from '../events';
import { isModuleEnabled, requireModule } from '../modules';
import { dateInZone } from '../quotes/dates';
import { withTenant, type TenantContextInput } from '../tenancy';
import { bannedPhrasesIn, reminderBody } from './templates';

// SPEC-3-09. Reminders for a client's own overdue invoices. The daily sweep opens a case for each overdue
// invoice and drafts the next reminder. Only the first reminder may go out without a person, and only when
// the owner turned that on; every later one waits for the owner's approval. Sending (send.ts) re-checks
// the invoice and the case and passes the outbound gate at send time. A payment cancels anything waiting.

/** Hard caps (section 7). An owner may make them stricter, never looser. */
export const MIN_DAYS_BETWEEN = 5;
export const MAX_REMINDERS = 5;
/** Stands in for the pay link in a stored draft; send.ts puts a fresh link in its place. */
export const LINK_PLACEHOLDER = '[pay link]';
export const OPEN_INVOICE = ['sent', 'viewed', 'partially_paid'] as const;
const WAITING = ['pending_approval', 'approved', 'sending', 'blocked'] as const;

export const DEFAULT_POLICY = {
  firstReminderAuto: false,
  firstReminderAfterDays: 1,
  cadenceDays: [7, 14, 30],
  channels: ['email'],
  minDaysBetween: MIN_DAYS_BETWEEN,
  maxReminders: MAX_REMINDERS
};
export type CollectionPolicy = typeof DEFAULT_POLICY;

export const policyPatchSchema = z.strictObject({
  firstReminderAuto: z.boolean().optional(),
  firstReminderAfterDays: z.number().int().min(0).max(60).optional(),
  cadenceDays: z.array(z.number().int().min(1).max(365)).min(1).max(4).optional(),
  channels: z
    .array(z.enum(['email', 'sms']))
    .min(1)
    .max(2)
    .optional(),
  minDaysBetween: z.number().int().min(MIN_DAYS_BETWEEN).max(90).optional(),
  maxReminders: z.number().int().min(1).max(MAX_REMINDERS).optional()
});

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const fields: Record<string, string[]> = {};
  for (const i of r.error.issues) (fields[String(i.path[0] ?? '_')] ??= []).push(i.code);
  throw new ValidationError(fields);
}

/** Approving, skipping and case decisions need the owner (or an admin) signed in, never a service key. */
export function assertCollectionsOwner(ctx: TenantContextInput): void {
  if (!ctx.userId || (ctx.role !== 'owner' && ctx.role !== 'admin'))
    throw new AppError('FORBIDDEN');
}

export async function readPolicy(tx: Tx): Promise<CollectionPolicy> {
  const [p] = await tx.select().from(collectionPolicies).limit(1);
  if (!p) return { ...DEFAULT_POLICY };
  return {
    firstReminderAuto: p.firstReminderAuto,
    firstReminderAfterDays: p.firstReminderAfterDays,
    cadenceDays: p.cadenceDays,
    channels: p.channels,
    minDaysBetween: Math.max(p.minDaysBetween, MIN_DAYS_BETWEEN),
    maxReminders: Math.min(p.maxReminders, MAX_REMINDERS)
  };
}

export async function getCollectionPolicy(ctx: TenantContextInput, opts: { db?: Db } = {}) {
  assertCollectionsOwner(ctx);
  return withTenant(ctx, (tx) => readPolicy(tx), opts);
}

export async function updateCollectionPolicy(
  ctx: TenantContextInput,
  input: unknown,
  opts: { db?: Db } = {}
) {
  assertCollectionsOwner(ctx);
  const patch = parse(policyPatchSchema, input);
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'collections', { tx });
      const next = { ...(await readPolicy(tx)), ...patch };
      await tx
        .insert(collectionPolicies)
        .values({ tenantId: ctx.tenantId, ...next, updatedBy: ctx.userId ?? null })
        .onConflictDoUpdate({
          target: collectionPolicies.tenantId,
          set: { ...next, updatedBy: ctx.userId ?? null, updatedAt: sql`now()` }
        });
      await audit(tx, {
        action: 'collections.policy_updated',
        entity: 'collection_policy',
        entityId: ctx.tenantId,
        after: next
      });
      return next;
    },
    opts
  );
}

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const money = (minor: number) => `$${(minor / 100).toFixed(2)}`;

/** The date the next draft appears: a cadence offset from the due date, never sooner than the cap allows. */
function nextDraftOn(
  policy: CollectionPolicy,
  dueOn: string,
  nextStep: number,
  lastSentDay: string | null
): string | null {
  if (nextStep > policy.maxReminders) return null;
  const offset =
    nextStep === 1
      ? policy.firstReminderAfterDays
      : (policy.cadenceDays[nextStep - 2] ?? policy.cadenceDays.at(-1)! + (nextStep - 1) * 7);
  const byCadence = addDays(dueOn, offset);
  const byCap = lastSentDay ? addDays(lastSentDay, policy.minDaysBetween) : byCadence;
  return byCadence > byCap ? byCadence : byCap;
}

export type SweepResult = { opened: number; drafted: number; toSend: string[] };

/**
 * The daily sweep for one tenant (queue `collections.daily`). Opens cases for overdue unpaid invoices and
 * drafts the next reminder where one is due. It never sends: it returns the ids of actions that are
 * approved and ready (an automatic first reminder, or a blocked one whose retry time has come), and
 * jobs.ts hands those to send.ts. Does nothing while the module is off.
 */
export async function runCollectionsSweep(
  tenantId: string,
  deps: { db?: Db; now?: Date } = {}
): Promise<SweepResult> {
  const now = deps.now ?? new Date();
  const ctx: TenantContextInput = { tenantId, role: 'system' };
  return withTenant(
    ctx,
    async (tx) => {
      const out: SweepResult = { opened: 0, drafted: 0, toSend: [] };
      if (!(await isModuleEnabled(ctx, 'collections', { tx }))) return out;
      const policy = await readPolicy(tx);
      const [tenant] = await tx
        .select({ name: tenants.name, tz: tenants.timezone })
        .from(tenants)
        .limit(1);
      const today = dateInZone(now, tenant?.tz ?? 'UTC');

      // 1. Open a case for every overdue, unpaid invoice that has none.
      const overdue = await tx
        .select({ id: invoices.id, contactId: invoices.contactId, dueOn: invoices.dueOn })
        .from(invoices)
        .leftJoin(collectionCases, eq(collectionCases.invoiceId, invoices.id))
        .where(
          and(
            inArray(invoices.status, [...OPEN_INVOICE]),
            isNull(invoices.deletedAt),
            sql`${invoices.dueOn} < ${today}`,
            isNull(collectionCases.id)
          )
        );
      for (const inv of overdue) {
        const [c] = await tx
          .insert(collectionCases)
          .values({
            tenantId,
            invoiceId: inv.id,
            contactId: inv.contactId,
            nextDraftOn: nextDraftOn(policy, inv.dueOn!, 1, null)
          })
          .onConflictDoNothing()
          .returning();
        if (!c) continue;
        out.opened += 1;
        await emitEvent(tx, {
          name: 'collections.case_opened',
          tenantId,
          actor: { type: 'system' },
          payload: { caseId: c.id, invoiceId: inv.id }
        });
      }

      // 2. Draft the next reminder for open cases whose date has come and that have nothing waiting.
      const due = await tx
        .select({ c: collectionCases, inv: invoices })
        .from(collectionCases)
        .innerJoin(invoices, eq(invoices.id, collectionCases.invoiceId))
        .where(and(eq(collectionCases.status, 'open'), lte(collectionCases.nextDraftOn, today)));
      for (const { c, inv } of due) {
        if (!OPEN_INVOICE.includes(inv.status as (typeof OPEN_INVOICE)[number]) || !inv.contactId)
          continue;
        const actions = await tx
          .select({ step: collectionActions.step, status: collectionActions.status })
          .from(collectionActions)
          .where(eq(collectionActions.caseId, c.id));
        if (actions.some((a) => (WAITING as readonly string[]).includes(a.status))) continue;
        const step = actions.reduce((m, a) => Math.max(m, a.step), 0) + 1;
        if (step > MAX_REMINDERS || c.remindersSent >= policy.maxReminders) {
          await tx
            .update(collectionCases)
            .set({ nextDraftOn: null, updatedAt: sql`now()` })
            .where(eq(collectionCases.id, c.id));
          continue;
        }
        const [contact] = await tx
          .select({ firstName: contacts.firstName })
          .from(contacts)
          .where(eq(contacts.id, inv.contactId))
          .limit(1);
        const body = reminderBody(step, {
          firstName: contact?.firstName || 'there',
          business: tenant?.name ?? 'us',
          invoiceNumber: inv.number ?? '',
          balance: money(inv.totalMinor - inv.amountPaidMinor),
          link: LINK_PLACEHOLDER
        });
        const banned = bannedPhrasesIn(body);
        // Only step 1, and only by the owner's own opt-in, goes out without approval.
        const auto = step === 1 && policy.firstReminderAuto && banned.length === 0;
        const [a] = await tx
          .insert(collectionActions)
          .values({
            tenantId,
            caseId: c.id,
            step,
            channel: policy.channels[0] === 'sms' ? 'sms' : 'email',
            body,
            status: auto ? 'approved' : 'pending_approval',
            warning: banned.length ? `banned_phrase:${banned.join(',')}` : null,
            decidedAt: auto ? now.toISOString() : null
          })
          .onConflictDoNothing()
          .returning();
        if (!a) continue;
        out.drafted += 1;
        await tx
          .update(collectionCases)
          .set({ nextDraftOn: null, updatedAt: sql`now()` })
          .where(eq(collectionCases.id, c.id));
        if (auto) out.toSend.push(a.id);
        else
          await emitEvent(tx, {
            name: 'collections.reminder_drafted',
            tenantId,
            actor: { type: 'system' },
            payload: { caseId: c.id, actionId: a.id, step }
          });
      }

      // 3. Blocked reminders whose next send window has come, and sends that stopped part way (a claim
      // left in `sending` past its retry time). Sending again is safe: the message has an idempotency key.
      const retry = await tx
        .select({ id: collectionActions.id })
        .from(collectionActions)
        .innerJoin(collectionCases, eq(collectionCases.id, collectionActions.caseId))
        .where(
          and(
            inArray(collectionActions.status, ['blocked', 'sending']),
            eq(collectionCases.status, 'open'),
            lte(collectionActions.retryAt, now.toISOString())
          )
        );
      out.toSend.push(...retry.map((r) => r.id));
      return out;
    },
    { db: deps.db }
  );
}

/** Lists cases with their actions, newest first. Owner and staff read; nothing here sends. */
export async function listCollectionCases(
  ctx: TenantContextInput,
  input: { status?: string } = {},
  opts: { db?: Db } = {}
) {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'collections', { tx });
      const cases = await tx
        .select()
        .from(collectionCases)
        .where(input.status ? eq(collectionCases.status, input.status) : undefined)
        .orderBy(desc(collectionCases.openedAt))
        .limit(200);
      if (!cases.length) return [];
      const actions = await tx
        .select()
        .from(collectionActions)
        .where(
          inArray(
            collectionActions.caseId,
            cases.map((c) => c.id)
          )
        )
        .orderBy(asc(collectionActions.step));
      return cases.map((c) => ({ ...c, actions: actions.filter((a) => a.caseId === c.id) }));
    },
    opts
  );
}

/**
 * The owner approves a drafted reminder, optionally with edited text. Idempotent: approving an action
 * that is already approved or sent returns it unchanged, so a double click sends once. Returns the action
 * id for send.ts when this call moved it to approved.
 */
export async function approveCollectionAction(
  ctx: TenantContextInput,
  actionId: string,
  input: unknown,
  opts: { db?: Db } = {}
): Promise<{ status: string; toSend: boolean }> {
  assertCollectionsOwner(ctx);
  const body = parse(
    z.strictObject({ body: z.string().trim().min(1).max(1500).optional() }),
    input
  );
  if (body.body) {
    const banned = bannedPhrasesIn(body.body);
    if (banned.length) throw new ValidationError({ body: ['banned_phrase'] });
  }
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'collections', { tx });
      const [a] = await tx
        .select()
        .from(collectionActions)
        .where(eq(collectionActions.id, actionId))
        .for('update')
        .limit(1);
      if (!a) throw new AppError('NOT_FOUND');
      if (a.status !== 'pending_approval') return { status: a.status, toSend: false };
      if (!body.body && a.warning?.startsWith('banned_phrase'))
        throw new ValidationError({ body: ['banned_phrase'] });
      const [c] = await tx
        .select({ status: collectionCases.status })
        .from(collectionCases)
        .where(eq(collectionCases.id, a.caseId))
        .limit(1);
      if (c?.status !== 'open')
        throw new AppError('CONFLICT', { message: 'Reminders are stopped for this invoice.' });
      await tx
        .update(collectionActions)
        .set({
          status: 'approved',
          body: body.body ?? a.body,
          warning: null,
          decidedBy: ctx.userId ?? null,
          decidedAt: sql`now()`
        })
        .where(eq(collectionActions.id, actionId));
      await emitEvent(tx, {
        name: 'collections.reminder_approved',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { actionId, caseId: a.caseId, edited: Boolean(body.body) }
      });
      return { status: 'approved', toSend: true };
    },
    opts
  );
}

export async function skipCollectionAction(
  ctx: TenantContextInput,
  actionId: string,
  opts: { db?: Db; now?: Date } = {}
) {
  assertCollectionsOwner(ctx);
  return withTenant(
    ctx,
    async (tx) => {
      const [a] = await tx
        .update(collectionActions)
        .set({ status: 'skipped', decidedBy: ctx.userId ?? null, decidedAt: sql`now()` })
        .where(
          and(
            eq(collectionActions.id, actionId),
            inArray(collectionActions.status, ['pending_approval', 'blocked'])
          )
        )
        .returning();
      if (!a)
        throw new AppError('CONFLICT', { message: 'Only a waiting reminder can be skipped.' });
      await scheduleNext(tx, a.caseId);
      await emitEvent(tx, {
        name: 'collections.reminder_skipped',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { actionId, caseId: a.caseId }
      });
      return a;
    },
    { db: opts.db }
  );
}

/** Sets when the next reminder for a case is drafted, from the policy, the due date and the last send. */
export async function scheduleNext(tx: Tx, caseId: string): Promise<void> {
  const [row] = await tx
    .select({ c: collectionCases, dueOn: invoices.dueOn })
    .from(collectionCases)
    .innerJoin(invoices, eq(invoices.id, collectionCases.invoiceId))
    .where(eq(collectionCases.id, caseId))
    .limit(1);
  if (!row?.dueOn) return;
  const policy = await readPolicy(tx);
  const steps = await tx
    .select({ step: collectionActions.step })
    .from(collectionActions)
    .where(eq(collectionActions.caseId, caseId));
  const next = steps.reduce((m, s) => Math.max(m, s.step), 0) + 1;
  const lastDay = row.c.lastSentAt ? row.c.lastSentAt.slice(0, 10) : null;
  const on =
    row.c.remindersSent >= policy.maxReminders || next > MAX_REMINDERS
      ? null
      : nextDraftOn(policy, row.dueOn, next, lastDay);
  await tx
    .update(collectionCases)
    .set({ nextDraftOn: on, updatedAt: sql`now()` })
    .where(eq(collectionCases.id, caseId));
}

const CASE_MOVES: Record<string, { to: string; from: string[]; event: string }> = {
  pause: { to: 'paused', from: ['open'], event: 'collections.case_paused' },
  dispute: { to: 'disputed', from: ['open', 'paused'], event: 'collections.case_paused' },
  resume: { to: 'open', from: ['paused'], event: 'collections.case_resumed' },
  close: { to: 'closed', from: ['open', 'paused', 'disputed'], event: 'collections.case_closed' }
};

/**
 * Pause, dispute, resume or close a case. Pausing, disputing and closing cancel every reminder that is
 * waiting, so nothing drafted before the decision can go out after it.
 */
export async function moveCollectionCase(
  ctx: TenantContextInput,
  caseId: string,
  move: 'pause' | 'dispute' | 'resume' | 'close',
  opts: { db?: Db; now?: Date } = {}
) {
  assertCollectionsOwner(ctx);
  const m = CASE_MOVES[move]!;
  return withTenant(
    ctx,
    async (tx) => {
      const [c] = await tx
        .update(collectionCases)
        .set({
          status: m.to,
          closedAt: m.to === 'closed' ? sql`now()` : null,
          updatedAt: sql`now()`
        })
        .where(and(eq(collectionCases.id, caseId), inArray(collectionCases.status, m.from)))
        .returning();
      if (!c) throw new AppError('CONFLICT', { message: 'That change is not possible now.' });
      if (m.to === 'open') await scheduleNext(tx, caseId);
      else await cancelWaiting(tx, caseId);
      await emitEvent(tx, {
        name: m.event,
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { caseId, status: m.to }
      });
      return c;
    },
    { db: opts.db }
  );
}

async function cancelWaiting(tx: Tx, caseId: string) {
  await tx
    .update(collectionActions)
    .set({ status: 'cancelled', decidedAt: sql`now()` })
    .where(
      and(eq(collectionActions.caseId, caseId), inArray(collectionActions.status, [...WAITING]))
    );
}

/**
 * Called inside the payment transaction (invoices/payments.ts). Any payment cancels the reminders that
 * are waiting, since their balance is now wrong; a fully paid invoice also closes its case.
 */
export async function onInvoicePaymentTx(
  tx: Tx,
  invoiceId: string,
  invoiceStatus: string
): Promise<void> {
  const [c] = await tx
    .select()
    .from(collectionCases)
    .where(eq(collectionCases.invoiceId, invoiceId))
    .limit(1);
  if (!c) return;
  await cancelWaiting(tx, c.id);
  if (invoiceStatus === 'paid' && c.status !== 'closed') {
    await tx
      .update(collectionCases)
      .set({ status: 'closed', closedAt: sql`now()`, nextDraftOn: null, updatedAt: sql`now()` })
      .where(eq(collectionCases.id, c.id));
    await emitEvent(tx, {
      name: 'collections.case_closed',
      tenantId: c.tenantId,
      actor: { type: 'system' },
      payload: { caseId: c.id, invoiceId, reason: 'paid' }
    });
  } else if (c.status === 'open') {
    await scheduleNext(tx, c.id);
  }
}
