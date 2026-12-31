import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../db/client';
import { ccTaskEvents, ccTaskTemplates, ccTasks } from '../db/schema';
import { AppError } from '../errors';
import { parseInput } from '../validation';
import {
  cadencePeriodKind,
  chicagoDay,
  periodOf,
  plannedOccurrences,
  previousPeriod,
  type RepeatRule
} from './periods';
import {
  SYSTEM_REFILL,
  taskCreateSchema,
  taskUpdateSchema,
  templateCreateSchema,
  templateUpdateSchema,
  type Actor,
  type Horizon,
  type TaskView,
  type TemplateView
} from './types';

// Every function runs inside a transaction that is already pinned to the agency workspace tenant. The
// caller (admin page or agent API) decides how it got there; row-level security allows only the admin
// and system roles in that tenant. Every change writes one cc_task_events row naming who made it.

type TaskRow = typeof ccTasks.$inferSelect;
type TemplateRow = typeof ccTaskTemplates.$inferSelect;

const actorColumns = (a: Actor) => ({
  actorKind: a.kind,
  actorLabel: a.label,
  actorUserId: a.kind === 'user' ? a.userId : null,
  actorAgentId: a.kind === 'agent' ? a.agentId : null
});

const ownerOf = (r: { ownerKind: string; ownerAgent: string | null }): TaskView['owner'] =>
  r.ownerKind === 'agent' && r.ownerAgent ? { kind: 'agent', agent: r.ownerAgent } : { kind: 'me' };

const linkOf = (r: {
  linkKind: string | null;
  linkId: string | null;
  linkLabel: string | null;
}): TaskView['link'] =>
  r.linkKind && r.linkId
    ? { kind: r.linkKind as 'client' | 'lead', id: r.linkId, label: r.linkLabel ?? '' }
    : null;

export function toTaskView(r: TaskRow, today: string): TaskView {
  return {
    id: r.id,
    title: r.title,
    notes: r.notes,
    horizon: r.horizon as Horizon,
    dueOn: r.dueOn,
    priority: r.priority as TaskView['priority'],
    owner: ownerOf(r),
    link: linkOf(r),
    status: r.status as 'open' | 'done',
    doneAt: r.doneAt,
    doneBy: r.doneByLabel,
    overdue: r.status === 'open' && r.dueOn !== null && r.dueOn < today,
    repeating: r.templateId !== null,
    sortOrder: r.sortOrder,
    createdBy: r.createdByLabel,
    createdAt: r.createdAt
  };
}

export function toTemplateView(r: TemplateRow): TemplateView {
  return {
    id: r.id,
    title: r.title,
    notes: r.notes,
    priority: r.priority as TemplateView['priority'],
    owner: ownerOf(r),
    link: linkOf(r),
    cadence: r.cadence as TemplateView['cadence'],
    weekdays: [...r.weekdays],
    monthDay: r.monthDay,
    active: r.active,
    createdOn: r.createdOn
  };
}

const snapshot = (r: TaskRow) => ({
  title: r.title,
  notes: r.notes,
  horizon: r.horizon,
  dueOn: r.dueOn,
  priority: r.priority,
  owner: ownerOf(r),
  link: linkOf(r),
  status: r.status
});

async function logEvent(
  tx: Tx,
  tenantId: string,
  actor: Actor,
  e: {
    action: (typeof ccTaskEvents.$inferInsert)['action'];
    taskId?: string | null;
    templateId?: string | null;
    before?: unknown;
    after?: unknown;
  }
) {
  await tx.insert(ccTaskEvents).values({
    tenantId,
    taskId: e.taskId ?? null,
    templateId: e.templateId ?? null,
    action: e.action,
    ...actorColumns(actor),
    before: e.before ?? null,
    after: e.after ?? null
  });
}

async function nextSortOrder(tx: Tx, horizon: Horizon): Promise<number> {
  const [r] = await tx
    .select({ max: sql<number>`coalesce(max(${ccTasks.sortOrder}), 0)` })
    .from(ccTasks)
    .where(and(eq(ccTasks.horizon, horizon), isNull(ccTasks.deletedAt)));
  return Number(r?.max ?? 0) + 1;
}

export async function listTasks(tx: Tx, now: Date = new Date()) {
  const today = chicagoDay(now);
  const open = await tx
    .select()
    .from(ccTasks)
    .where(and(eq(ccTasks.status, 'open'), isNull(ccTasks.deletedAt)))
    .orderBy(asc(ccTasks.sortOrder), asc(ccTasks.createdAt));
  const views = open.map((r) => toTaskView(r, today));
  const byHorizon = (h: Horizon) =>
    views
      .filter((v) => v.horizon === h)
      // Carried-over (overdue) tasks first, oldest due date first, then the saved order.
      .sort((a, b) =>
        a.overdue !== b.overdue
          ? a.overdue
            ? -1
            : 1
          : a.overdue && b.overdue
            ? (a.dueOn ?? '').localeCompare(b.dueOn ?? '') || a.sortOrder - b.sortOrder
            : a.sortOrder - b.sortOrder
      );
  return {
    today: byHorizon('today'),
    week: byHorizon('week'),
    month: byHorizon('month'),
    asOf: today
  };
}

export async function listCompleted(tx: Tx, opts: { limit?: number; now?: Date } = {}) {
  const today = chicagoDay(opts.now ?? new Date());
  const rows = await tx
    .select()
    .from(ccTasks)
    .where(and(eq(ccTasks.status, 'done'), isNull(ccTasks.deletedAt)))
    .orderBy(desc(ccTasks.doneAt))
    .limit(Math.min(Math.max(opts.limit ?? 50, 1), 200));
  return rows.map((r) => toTaskView(r, today));
}

export async function getTask(tx: Tx, id: string, now: Date = new Date()) {
  if (!z.uuid().safeParse(id).success) throw new AppError('NOT_FOUND');
  const [row] = await tx
    .select()
    .from(ccTasks)
    .where(and(eq(ccTasks.id, id), isNull(ccTasks.deletedAt)))
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND');
  return { row, view: toTaskView(row, chicagoDay(now)) };
}

export async function createTask(
  tx: Tx,
  tenantId: string,
  actor: Actor,
  raw: unknown,
  now: Date = new Date()
): Promise<TaskView> {
  const input = parseInput(taskCreateSchema, raw);
  const [row] = await tx
    .insert(ccTasks)
    .values({
      tenantId,
      title: input.title,
      notes: input.notes,
      horizon: input.horizon,
      dueOn: input.dueOn,
      priority: input.priority,
      ownerKind: input.owner.kind,
      ownerAgent: input.owner.kind === 'agent' ? input.owner.agent : null,
      linkKind: input.link?.kind ?? null,
      linkId: input.link?.id ?? null,
      linkLabel: input.link?.label ?? null,
      sortOrder: await nextSortOrder(tx, input.horizon),
      createdByKind: actor.kind,
      createdByLabel: actor.label
    })
    .returning();
  await logEvent(tx, tenantId, actor, { action: 'create', taskId: row!.id, after: snapshot(row!) });
  return toTaskView(row!, chicagoDay(now));
}

export async function updateTask(
  tx: Tx,
  tenantId: string,
  actor: Actor,
  id: string,
  raw: unknown,
  now: Date = new Date()
): Promise<TaskView> {
  const patch = parseInput(taskUpdateSchema, raw);
  const { row: before, view } = await getTask(tx, id, now);
  // Completing a done task or reopening an open one changes nothing and writes no log row.
  if (Object.keys(patch).length === 1 && patch.status === before.status) return view;
  const set: Partial<typeof ccTasks.$inferInsert> = { updatedAt: new Date().toISOString() };
  if (patch.title !== undefined) set.title = patch.title;
  if (patch.notes !== undefined) set.notes = patch.notes;
  if (patch.dueOn !== undefined) set.dueOn = patch.dueOn;
  if (patch.priority !== undefined) set.priority = patch.priority;
  if (patch.horizon !== undefined && patch.horizon !== before.horizon) {
    set.horizon = patch.horizon;
    set.sortOrder = await nextSortOrder(tx, patch.horizon);
  }
  if (patch.owner !== undefined) {
    set.ownerKind = patch.owner.kind;
    set.ownerAgent = patch.owner.kind === 'agent' ? patch.owner.agent : null;
  }
  if (patch.link !== undefined) {
    set.linkKind = patch.link?.kind ?? null;
    set.linkId = patch.link?.id ?? null;
    set.linkLabel = patch.link?.label ?? null;
  }
  let action: 'update' | 'complete' | 'reopen' = 'update';
  if (patch.status === 'done' && before.status !== 'done') {
    set.status = 'done';
    set.doneAt = new Date().toISOString();
    set.doneByLabel = actor.label;
    action = 'complete';
  } else if (patch.status === 'open' && before.status !== 'open') {
    set.status = 'open';
    set.doneAt = null;
    set.doneByLabel = null;
    action = 'reopen';
  }
  const [after] = await tx.update(ccTasks).set(set).where(eq(ccTasks.id, id)).returning();
  await logEvent(tx, tenantId, actor, {
    action,
    taskId: id,
    before: snapshot(before),
    after: snapshot(after!)
  });
  return toTaskView(after!, chicagoDay(now));
}

export const completeTask = (tx: Tx, tenantId: string, actor: Actor, id: string, now?: Date) =>
  updateTask(tx, tenantId, actor, id, { status: 'done' }, now);

export async function deleteTask(tx: Tx, tenantId: string, actor: Actor, id: string) {
  const { row } = await getTask(tx, id);
  await tx
    .update(ccTasks)
    .set({ deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
    .where(eq(ccTasks.id, id));
  await logEvent(tx, tenantId, actor, { action: 'delete', taskId: id, before: snapshot(row) });
}

/** Saves the order of one list. `ids` is the full new order of that list's open tasks. */
export async function reorderTasks(
  tx: Tx,
  tenantId: string,
  actor: Actor,
  horizon: Horizon,
  ids: string[]
) {
  const current = await tx
    .select({ id: ccTasks.id })
    .from(ccTasks)
    .where(
      and(eq(ccTasks.horizon, horizon), eq(ccTasks.status, 'open'), isNull(ccTasks.deletedAt))
    );
  const have = new Set(current.map((r) => r.id));
  if (
    ids.length !== have.size ||
    new Set(ids).size !== ids.length ||
    !ids.every((i) => have.has(i))
  )
    throw new AppError('VALIDATION_FAILED', {
      message: 'The new order must list every open task in that list once.'
    });
  for (const [i, id] of ids.entries())
    await tx
      .update(ccTasks)
      .set({ sortOrder: i + 1, updatedAt: new Date().toISOString() })
      .where(eq(ccTasks.id, id));
  await logEvent(tx, tenantId, actor, { action: 'reorder', after: { horizon, ids } });
}

// ---- repeating tasks -------------------------------------------------------------------------

export async function listTemplates(tx: Tx): Promise<TemplateView[]> {
  const rows = await tx
    .select()
    .from(ccTaskTemplates)
    .where(isNull(ccTaskTemplates.deletedAt))
    .orderBy(asc(ccTaskTemplates.createdAt));
  return rows.map(toTemplateView);
}

export async function createTemplate(
  tx: Tx,
  tenantId: string,
  actor: Actor,
  raw: unknown,
  now: Date = new Date()
): Promise<TemplateView> {
  const i = parseInput(templateCreateSchema, raw);
  const [row] = await tx
    .insert(ccTaskTemplates)
    .values({
      tenantId,
      title: i.title,
      notes: i.notes,
      priority: i.priority,
      ownerKind: i.owner.kind,
      ownerAgent: i.owner.kind === 'agent' ? i.owner.agent : null,
      linkKind: i.link?.kind ?? null,
      linkId: i.link?.id ?? null,
      linkLabel: i.link?.label ?? null,
      cadence: i.cadence,
      weekdays: i.cadence === 'weekly' ? [...new Set(i.weekdays)].toSorted((a, b) => a - b) : [],
      monthDay: i.cadence === 'monthly' ? i.monthDay : null,
      createdOn: chicagoDay(now),
      createdByKind: actor.kind === 'system' ? 'user' : actor.kind,
      createdByLabel: actor.label
    })
    .returning();
  await logEvent(tx, tenantId, actor, {
    action: 'template_create',
    templateId: row!.id,
    after: toTemplateView(row!)
  });
  await refillTemplates(tx, tenantId, now);
  return toTemplateView(row!);
}

export async function updateTemplate(
  tx: Tx,
  tenantId: string,
  actor: Actor,
  id: string,
  raw: unknown,
  now: Date = new Date()
): Promise<TemplateView> {
  const patch = parseInput(templateUpdateSchema, raw);
  const [before] = await tx
    .select()
    .from(ccTaskTemplates)
    .where(and(eq(ccTaskTemplates.id, id), isNull(ccTaskTemplates.deletedAt)))
    .limit(1);
  if (!before) throw new AppError('NOT_FOUND');
  const cadence = (patch.cadence ?? before.cadence) as RepeatRule['cadence'];
  const merged = templateCreateSchema.safeParse({
    title: patch.title ?? before.title,
    notes: patch.notes ?? before.notes,
    priority: patch.priority ?? before.priority,
    owner: patch.owner ?? ownerOf(before),
    link: patch.link === undefined ? linkOf(before) : patch.link,
    cadence,
    weekdays: patch.weekdays ?? [...before.weekdays],
    monthDay: patch.monthDay === undefined ? before.monthDay : patch.monthDay
  });
  if (!merged.success)
    throw new AppError('VALIDATION_FAILED', { message: merged.error.issues[0]?.message });
  const i = merged.data;
  const newWeekdays =
    i.cadence === 'weekly' ? [...new Set(i.weekdays)].toSorted((a, b) => a - b) : [];
  const newMonthDay = i.cadence === 'monthly' ? i.monthDay : null;
  const ruleChanged =
    i.cadence !== before.cadence ||
    newMonthDay !== before.monthDay ||
    newWeekdays.join() !== [...before.weekdays].join();
  const [after] = await tx
    .update(ccTaskTemplates)
    .set({
      title: i.title,
      notes: i.notes,
      priority: i.priority,
      ownerKind: i.owner.kind,
      ownerAgent: i.owner.kind === 'agent' ? i.owner.agent : null,
      linkKind: i.link?.kind ?? null,
      linkId: i.link?.id ?? null,
      linkLabel: i.link?.label ?? null,
      cadence: i.cadence,
      weekdays: i.cadence === 'weekly' ? [...new Set(i.weekdays)].toSorted((a, b) => a - b) : [],
      monthDay: i.cadence === 'monthly' ? i.monthDay : null,
      active: patch.active ?? before.active,
      // A changed rule re-fills only the current period; past periods are left as they were.
      ...(ruleChanged
        ? {
            lastPeriodStart: previousPeriod(periodOf(cadencePeriodKind(i.cadence), chicagoDay(now)))
              .start
          }
        : {}),
      updatedAt: new Date().toISOString()
    })
    .where(eq(ccTaskTemplates.id, id))
    .returning();
  await logEvent(tx, tenantId, actor, {
    action: 'template_update',
    templateId: id,
    before: toTemplateView(before),
    after: toTemplateView(after!)
  });
  await refillTemplates(tx, tenantId, now);
  return toTemplateView(after!);
}

/** Stops a repeating task. Copies already made, done or not, stay in the lists and in history. */
export async function deleteTemplate(tx: Tx, tenantId: string, actor: Actor, id: string) {
  const [before] = await tx
    .select()
    .from(ccTaskTemplates)
    .where(and(eq(ccTaskTemplates.id, id), isNull(ccTaskTemplates.deletedAt)))
    .limit(1);
  if (!before) throw new AppError('NOT_FOUND');
  await tx
    .update(ccTaskTemplates)
    .set({ deletedAt: new Date().toISOString(), active: false })
    .where(eq(ccTaskTemplates.id, id));
  await logEvent(tx, tenantId, actor, {
    action: 'template_delete',
    templateId: id,
    before: toTemplateView(before)
  });
}

const horizonForCadence = (c: string): Horizon =>
  c === 'daily' ? 'today' : c === 'weekly' ? 'week' : 'month';

/**
 * Fills every active repeating task for the period `now` falls in (Chicago time) and any weekly or
 * monthly period missed since. Safe to run any number of times: a copy is unique per template and due
 * day. Unfinished copies from earlier periods are never touched, so they stay open and show overdue.
 * Returns how many tasks were made.
 */
export async function refillTemplates(
  tx: Tx,
  tenantId: string,
  now: Date = new Date()
): Promise<number> {
  const today = chicagoDay(now);
  const templates = await tx
    .select()
    .from(ccTaskTemplates)
    .where(and(eq(ccTaskTemplates.active, true), isNull(ccTaskTemplates.deletedAt)))
    .for('update');
  let made = 0;
  for (const t of templates) {
    const plan = plannedOccurrences({
      rule: {
        cadence: t.cadence as RepeatRule['cadence'],
        weekdays: t.weekdays,
        monthDay: t.monthDay
      },
      createdOn: t.createdOn,
      lastPeriodStart: t.lastPeriodStart,
      today
    });
    if (plan.periodStarts.length === 0) continue;
    for (const dueOn of plan.dueDays) {
      const horizon = horizonForCadence(t.cadence);
      const inserted = await tx
        .insert(ccTasks)
        .values({
          tenantId,
          title: t.title,
          notes: t.notes,
          horizon,
          dueOn,
          priority: t.priority,
          ownerKind: t.ownerKind,
          ownerAgent: t.ownerAgent,
          linkKind: t.linkKind,
          linkId: t.linkId,
          linkLabel: t.linkLabel,
          sortOrder: await nextSortOrder(tx, horizon),
          templateId: t.id,
          createdByKind: 'system',
          createdByLabel: SYSTEM_REFILL.label
        })
        .onConflictDoNothing()
        .returning({ id: ccTasks.id });
      if (inserted[0]) {
        made += 1;
        await logEvent(tx, tenantId, SYSTEM_REFILL, {
          action: 'refill',
          taskId: inserted[0].id,
          templateId: t.id,
          after: { dueOn }
        });
      }
    }
    await tx
      .update(ccTaskTemplates)
      .set({ lastPeriodStart: plan.periodStarts[plan.periodStarts.length - 1]! })
      .where(eq(ccTaskTemplates.id, t.id));
  }
  return made;
}

export async function listEvents(tx: Tx, opts: { taskId?: string; limit?: number } = {}) {
  const rows = await tx
    .select()
    .from(ccTaskEvents)
    .where(opts.taskId ? eq(ccTaskEvents.taskId, opts.taskId) : undefined)
    .orderBy(desc(ccTaskEvents.at))
    .limit(Math.min(Math.max(opts.limit ?? 50, 1), 200));
  return rows.map((r) => ({
    id: r.id,
    taskId: r.taskId,
    templateId: r.templateId,
    action: r.action,
    actorKind: r.actorKind,
    actorLabel: r.actorLabel,
    at: r.at,
    before: r.before,
    after: r.after
  }));
}
