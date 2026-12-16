import { and, asc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../db/client';
import {
  appointments,
  availabilityExceptions,
  availabilityRules,
  bookingFollowupSettings,
  bookingReminderSettings,
  resources,
  serviceResources,
  services
} from '../db/schema';
import { audit } from '../audit';
import { AppError, ValidationError } from '../errors';
import { emitEvent } from '../events';
import { isValidTimeZone } from '../consent/quiet-hours';
import { parseInput, uuidSchema } from '../validation';

// SPEC-2-01 and 2-03/2-06 settings, as functions that run in the caller's tenant transaction. The
// service API and MCP tools call them; the booking settings screens (T2-B) call the same functions.
// Writers must be owner, admin or the service API (`system`): the route layer checks that.

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const int = (min: number, max: number) => z.number().int().min(min).max(max);

export const serviceCreateSchema = z.strictObject({
  slug: z.string().regex(/^[a-z0-9-]{2,40}$/),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).nullish(),
  durationMinutes: int(5, 1440),
  bufferBeforeMinutes: int(0, 240).default(0),
  bufferAfterMinutes: int(0, 240).default(0),
  slotStepMinutes: int(5, 240).default(15),
  minNoticeMinutes: int(0, 525600).default(120),
  maxHorizonDays: int(1, 365).default(60),
  public: z.boolean().default(false),
  active: z.boolean().default(true),
  intakeQuestions: z.array(z.record(z.string(), z.unknown())).max(20).default([]),
  sort: int(0, 1000).default(0),
  resourceIds: z.array(uuidSchema).max(50).optional()
});
export const serviceUpdateSchema = serviceCreateSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty' });

export const resourceCreateSchema = z.strictObject({
  kind: z.enum(['staff', 'room', 'crew', 'calendar']).default('calendar'),
  name: z.string().trim().min(1).max(120),
  userId: uuidSchema.nullish(),
  timezone: z.string().refine(isValidTimeZone, 'invalid_timezone').nullish(),
  active: z.boolean().default(true)
});
export const resourceUpdateSchema = resourceCreateSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty' });

export const rulesSchema = z.strictObject({
  rules: z
    .array(
      z
        .strictObject({
          weekday: int(1, 7),
          startTime: hhmm,
          endTime: hhmm,
          effectiveFrom: isoDay.nullish(),
          effectiveTo: isoDay.nullish()
        })
        .refine((r) => r.endTime > r.startTime, { message: 'end_before_start', path: ['endTime'] })
    )
    .max(100)
});

export const exceptionSchema = z
  .strictObject({
    resourceId: uuidSchema.nullish(),
    onDate: isoDay,
    kind: z.enum(['closed', 'custom']),
    startTime: hhmm.nullish(),
    endTime: hhmm.nullish(),
    reason: z.string().trim().max(200).nullish()
  })
  .refine(
    (e) =>
      e.kind === 'closed'
        ? !e.startTime && !e.endTime
        : !!e.startTime && !!e.endTime && e.endTime > e.startTime,
    { message: 'times_do_not_match_kind', path: ['kind'] }
  );
export const exceptionRangeSchema = z.strictObject({
  from: isoDay.optional(),
  to: isoDay.optional()
});

const TEMPLATE_KINDS = ['confirmation', 'reminder', 'cancelled', 'rescheduled'] as const;
export const bookingSettingsSchema = z
  .strictObject({
    confirmationEnabled: z.boolean(),
    offsetsMinutes: z.array(int(15, 20160)).max(4),
    channelPreference: z.enum(['sms_then_email', 'email_only', 'sms_only']),
    templates: z.strictObject(
      Object.fromEntries(TEMPLATE_KINDS.map((k) => [k, z.string().trim().max(600).optional()]))
    ),
    rebookEnabled: z.boolean(),
    rebookDelayMinutes: int(15, 4320),
    rebookTemplate: z.string().trim().max(600).nullable(),
    autoCloseEnabled: z.boolean(),
    autoCloseGraceMinutes: int(30, 1440)
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'empty' });

type Ctx = { tenantId: string; userId?: string };
const actor = (c: Ctx) => ({ type: 'user' as const, id: c.userId });
const pgCode = (e: unknown) =>
  (e as { code?: string; cause?: { code?: string } })?.code ??
  (e as { cause?: { code?: string } })?.cause?.code;

// ---------- services

export async function listServices(tx: Tx) {
  const rows = await tx.select().from(services).orderBy(asc(services.sort), asc(services.name));
  const links = await tx.select().from(serviceResources);
  return rows.map((s) => ({
    ...s,
    resourceIds: links.filter((l) => l.serviceId === s.id).map((l) => l.resourceId)
  }));
}

async function setServiceResources(tx: Tx, serviceId: string, ids: string[]) {
  const found = ids.length
    ? await tx.select({ id: resources.id }).from(resources).where(inArray(resources.id, ids))
    : [];
  if (found.length !== new Set(ids).size) throw new ValidationError({ resourceIds: ['not_found'] });
  await tx.delete(serviceResources).where(eq(serviceResources.serviceId, serviceId));
  if (ids.length)
    await tx.insert(serviceResources).values(
      [...new Set(ids)].map((resourceId) => ({
        tenantId: sql`app_tenant_id()` as unknown as string,
        serviceId,
        resourceId
      }))
    );
}

export async function createService(tx: Tx, c: Ctx, body: unknown) {
  const { resourceIds, ...v } = parseInput(serviceCreateSchema, body);
  try {
    const [row] = await tx
      .insert(services)
      .values({
        ...v,
        tenantId: sql`app_tenant_id()` as unknown as string,
        description: v.description ?? null
      })
      .returning();
    if (resourceIds) await setServiceResources(tx, row.id, resourceIds);
    await audit(tx, {
      action: 'service.create',
      entity: 'service',
      entityId: row.id,
      after: { slug: row.slug }
    });
    await emitEvent(tx, {
      name: 'service.updated',
      tenantId: c.tenantId,
      actor: actor(c),
      payload: { id: row.id }
    });
    return { ...row, resourceIds: resourceIds ?? [] };
  } catch (e) {
    if (pgCode(e) === '23505') throw new ValidationError({ slug: ['in_use'] });
    throw e;
  }
}

export async function updateService(tx: Tx, c: Ctx, id: string, body: unknown) {
  parseInput(uuidSchema, id);
  const { resourceIds, ...v } = parseInput(serviceUpdateSchema, body);
  try {
    const [row] = Object.keys(v).length
      ? await tx
          .update(services)
          .set({ ...v, updatedAt: sql`now()` })
          .where(eq(services.id, id))
          .returning()
      : await tx.select().from(services).where(eq(services.id, id)).limit(1);
    if (!row) throw new AppError('NOT_FOUND');
    if (resourceIds) await setServiceResources(tx, id, resourceIds);
    await audit(tx, {
      action: 'service.update',
      entity: 'service',
      entityId: id,
      after: { fields: Object.keys(body as object) }
    });
    await emitEvent(tx, {
      name: 'service.updated',
      tenantId: c.tenantId,
      actor: actor(c),
      payload: { id }
    });
    const links = await tx
      .select()
      .from(serviceResources)
      .where(eq(serviceResources.serviceId, id));
    return { ...row, resourceIds: links.map((l) => l.resourceId) };
  } catch (e) {
    if (pgCode(e) === '23505') throw new ValidationError({ slug: ['in_use'] });
    throw e;
  }
}

// ---------- resources

export async function listResources(tx: Tx) {
  const rows = await tx.select().from(resources).orderBy(asc(resources.createdAt));
  const rules = await tx.select().from(availabilityRules);
  return rows.map((r) => ({
    ...r,
    rules: rules
      .filter((x) => x.resourceId === r.id)
      .map((x) => ({
        weekday: x.weekday,
        startTime: x.startTime.slice(0, 5),
        endTime: x.endTime.slice(0, 5),
        effectiveFrom: x.effectiveFrom,
        effectiveTo: x.effectiveTo
      }))
  }));
}

export async function createResource(tx: Tx, c: Ctx, body: unknown) {
  const v = parseInput(resourceCreateSchema, body);
  try {
    const [row] = await tx
      .insert(resources)
      .values({
        ...v,
        tenantId: sql`app_tenant_id()` as unknown as string,
        userId: v.userId ?? null,
        timezone: v.timezone ?? null
      })
      .returning();
    await audit(tx, {
      action: 'resource.create',
      entity: 'resource',
      entityId: row.id,
      after: { name: row.name }
    });
    await emitEvent(tx, {
      name: 'availability.updated',
      tenantId: c.tenantId,
      actor: actor(c),
      payload: { id: row.id }
    });
    return row;
  } catch (e) {
    if (pgCode(e) === '23505') throw new ValidationError({ name: ['in_use'] });
    throw e;
  }
}

export async function updateResource(tx: Tx, c: Ctx, id: string, body: unknown, now = new Date()) {
  parseInput(uuidSchema, id);
  const v = parseInput(resourceUpdateSchema, body);
  if (v.active === false) {
    // a resource with future bookings cannot be switched off (SPEC-2-01 section 11)
    const future = await tx
      .select({ id: appointments.id })
      .from(appointments)
      .where(
        and(
          eq(appointments.resourceId, id),
          ne(appointments.status, 'cancelled'),
          gte(appointments.startsAt, now.toISOString())
        )
      )
      .limit(1);
    if (future.length) throw new AppError('CONFLICT', { message: 'has_future_bookings' });
  }
  try {
    const [row] = await tx
      .update(resources)
      .set({ ...v, updatedAt: sql`now()` })
      .where(eq(resources.id, id))
      .returning();
    if (!row) throw new AppError('NOT_FOUND');
    await audit(tx, {
      action: 'resource.update',
      entity: 'resource',
      entityId: id,
      after: { fields: Object.keys(v) }
    });
    await emitEvent(tx, {
      name: 'availability.updated',
      tenantId: c.tenantId,
      actor: actor(c),
      payload: { id }
    });
    return row;
  } catch (e) {
    if (pgCode(e) === '23505') throw new ValidationError({ name: ['in_use'] });
    throw e;
  }
}

/** Replaces all weekly windows of one resource. Overlapping windows are refused by the database. */
export async function setResourceRules(tx: Tx, c: Ctx, resourceId: string, body: unknown) {
  parseInput(uuidSchema, resourceId);
  const { rules } = parseInput(rulesSchema, body);
  const [r] = await tx
    .select({ id: resources.id })
    .from(resources)
    .where(eq(resources.id, resourceId))
    .limit(1);
  if (!r) throw new AppError('NOT_FOUND');
  await tx.delete(availabilityRules).where(eq(availabilityRules.resourceId, resourceId));
  try {
    if (rules.length)
      await tx.insert(availabilityRules).values(
        rules.map((x) => ({
          tenantId: sql`app_tenant_id()` as unknown as string,
          resourceId,
          weekday: x.weekday,
          startTime: x.startTime,
          endTime: x.endTime,
          effectiveFrom: x.effectiveFrom ?? null,
          effectiveTo: x.effectiveTo ?? null
        }))
      );
    // deferrable constraint: check now so the error surfaces here
    await tx.execute(sql`set constraints availability_rules_no_overlap immediate`);
  } catch (e) {
    if (pgCode(e) === '23P01') throw new ValidationError({ rules: ['overlapping_windows'] });
    throw e;
  }
  await audit(tx, {
    action: 'availability.rules_set',
    entity: 'resource',
    entityId: resourceId,
    after: { windows: rules.length }
  });
  await emitEvent(tx, {
    name: 'availability.updated',
    tenantId: c.tenantId,
    actor: actor(c),
    payload: { id: resourceId }
  });
  return { resourceId, rules };
}

// ---------- exceptions

export async function listExceptions(tx: Tx, query: unknown) {
  const q = parseInput(exceptionRangeSchema, query ?? {});
  return tx
    .select()
    .from(availabilityExceptions)
    .where(
      and(
        q.from ? gte(availabilityExceptions.onDate, q.from) : undefined,
        q.to ? lte(availabilityExceptions.onDate, q.to) : undefined
      )
    )
    .orderBy(asc(availabilityExceptions.onDate));
}

export async function createException(tx: Tx, c: Ctx, body: unknown) {
  const v = parseInput(exceptionSchema, body);
  if (v.resourceId) {
    const [r] = await tx
      .select({ id: resources.id })
      .from(resources)
      .where(eq(resources.id, v.resourceId))
      .limit(1);
    if (!r) throw new ValidationError({ resourceId: ['not_found'] });
  }
  const [row] = await tx
    .insert(availabilityExceptions)
    .values({
      tenantId: sql`app_tenant_id()` as unknown as string,
      resourceId: v.resourceId ?? null,
      onDate: v.onDate,
      kind: v.kind,
      startTime: v.startTime ?? null,
      endTime: v.endTime ?? null,
      reason: v.reason ?? null
    })
    .returning();
  await audit(tx, {
    action: 'availability.exception_add',
    entity: 'availability_exception',
    entityId: row.id,
    after: { onDate: row.onDate, kind: row.kind }
  });
  await emitEvent(tx, {
    name: 'availability.updated',
    tenantId: c.tenantId,
    actor: actor(c),
    payload: { id: row.id }
  });
  return row;
}

export async function deleteException(tx: Tx, c: Ctx, id: string) {
  parseInput(uuidSchema, id);
  const rows = await tx
    .delete(availabilityExceptions)
    .where(eq(availabilityExceptions.id, id))
    .returning({ id: availabilityExceptions.id });
  if (!rows.length) throw new AppError('NOT_FOUND');
  await audit(tx, {
    action: 'availability.exception_remove',
    entity: 'availability_exception',
    entityId: id
  });
  await emitEvent(tx, {
    name: 'availability.updated',
    tenantId: c.tenantId,
    actor: actor(c),
    payload: { id }
  });
  return { id };
}

// ---------- reminder and follow-up settings

const DEFAULT_SETTINGS = {
  confirmationEnabled: true,
  offsetsMinutes: [1440, 120],
  channelPreference: 'sms_then_email',
  templates: {} as Record<string, string>,
  rebookEnabled: false,
  rebookDelayMinutes: 60,
  rebookTemplate: null as string | null,
  autoCloseEnabled: false,
  autoCloseGraceMinutes: 120
};

export async function getBookingSettings(tx: Tx) {
  const [r] = await tx.select().from(bookingReminderSettings).limit(1);
  const [f] = await tx.select().from(bookingFollowupSettings).limit(1);
  return {
    confirmationEnabled: r?.confirmationEnabled ?? DEFAULT_SETTINGS.confirmationEnabled,
    offsetsMinutes: r?.offsetsMinutes ?? DEFAULT_SETTINGS.offsetsMinutes,
    channelPreference: r?.channelPreference ?? DEFAULT_SETTINGS.channelPreference,
    templates: (r?.templates ?? {}) as Record<string, string>,
    rebookEnabled: f?.rebookEnabled ?? DEFAULT_SETTINGS.rebookEnabled,
    rebookDelayMinutes: f?.rebookDelayMinutes ?? DEFAULT_SETTINGS.rebookDelayMinutes,
    rebookTemplate: f?.rebookTemplate ?? null,
    autoCloseEnabled: f?.autoCloseEnabled ?? DEFAULT_SETTINGS.autoCloseEnabled,
    autoCloseGraceMinutes: f?.autoCloseGraceMinutes ?? DEFAULT_SETTINGS.autoCloseGraceMinutes
  };
}

export async function updateBookingSettings(tx: Tx, _c: Ctx, body: unknown) {
  const v = parseInput(bookingSettingsSchema, body);
  const tid = sql`app_tenant_id()` as unknown as string;
  const rem = {
    ...(v.confirmationEnabled !== undefined ? { confirmationEnabled: v.confirmationEnabled } : {}),
    ...(v.offsetsMinutes !== undefined ? { offsetsMinutes: [...new Set(v.offsetsMinutes)] } : {}),
    ...(v.channelPreference !== undefined ? { channelPreference: v.channelPreference } : {}),
    ...(v.templates !== undefined ? { templates: v.templates } : {})
  };
  const fol = {
    ...(v.rebookEnabled !== undefined ? { rebookEnabled: v.rebookEnabled } : {}),
    ...(v.rebookDelayMinutes !== undefined ? { rebookDelayMinutes: v.rebookDelayMinutes } : {}),
    ...(v.rebookTemplate !== undefined ? { rebookTemplate: v.rebookTemplate } : {}),
    ...(v.autoCloseEnabled !== undefined ? { autoCloseEnabled: v.autoCloseEnabled } : {}),
    ...(v.autoCloseGraceMinutes !== undefined
      ? { autoCloseGraceMinutes: v.autoCloseGraceMinutes }
      : {})
  };
  if (Object.keys(rem).length)
    await tx
      .insert(bookingReminderSettings)
      .values({ tenantId: tid, ...rem })
      .onConflictDoUpdate({
        target: bookingReminderSettings.tenantId,
        set: { ...rem, updatedAt: sql`now()` }
      });
  if (Object.keys(fol).length)
    await tx
      .insert(bookingFollowupSettings)
      .values({ tenantId: tid, ...fol })
      .onConflictDoUpdate({
        target: bookingFollowupSettings.tenantId,
        set: { ...fol, updatedAt: sql`now()` }
      });
  await audit(tx, {
    action: 'booking.settings_update',
    entity: 'booking_settings',
    after: { fields: Object.keys(v) }
  });
  return getBookingSettings(tx);
}
