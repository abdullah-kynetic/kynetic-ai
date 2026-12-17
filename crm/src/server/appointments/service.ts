import { and, eq, gt, isNull, lt, ne, sql } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import { appointments, contacts, deals, tenants } from '../db/schema';
import { audit } from '../audit';
import { recordActivity } from '../activity';
import { emitEvent } from '../events';
import { AppError, ValidationError } from '../errors';
import { withTenant, type TenantContextInput } from '../tenancy';
import { parseInput, uuidSchema } from '../validation';
import { businessHoursSchema, type BusinessHours } from '../settings/hours';
import { availableSlots } from './availability';
import { assertServiceSlot, ensureDefaultResource, loadService } from './scheduling';
import { resources } from '../db/schema';
import { z } from 'zod';

export const isoDate = z.coerce.date();
export const appointmentInput = z
  .object({
    contactId: uuidSchema.nullish(),
    dealId: uuidSchema.nullish(),
    startsAt: isoDate,
    endsAt: isoDate.optional(),
    serviceId: uuidSchema.nullish(),
    resourceId: uuidSchema.nullish(),
    source: z
      .enum(['staff', 'alex', 'api', 'public_page', 'calendar_sync', 'agency_page'])
      .optional(),
    address: z.record(z.string(), z.unknown()).default({}),
    notes: z.string().trim().max(20000).nullish(),
    externalEventId: z.string().trim().min(1).max(200).nullish()
  })
  .strict();
export const availabilityInputSchema = z
  .object({
    from: isoDate,
    to: isoDate,
    durationMinutes: z.number().int().min(1).max(1440),
    bufferMinutes: z.number().int().min(0).max(240).default(0),
    slotMinutes: z.number().int().min(1).max(1440).optional()
  })
  .strict();
export type BookAppointmentInput = z.input<typeof appointmentInput>;
export type AvailabilityInput = z.input<typeof availabilityInputSchema>;
export type Appointment = typeof appointments.$inferSelect;
export const appointmentStatusSchema = z.enum(['scheduled', 'completed', 'no_show', 'cancelled']);

/** Service-API writes pass origin 'service-api' so automations skip them, as the contact writes do. */
export type AppointmentOpts = { db?: Db; tx?: Tx; origin?: 'service-api' };
const originTag = (opts: AppointmentOpts) => (opts.origin ? { origin: opts.origin } : {});

function run<T>(ctx: TenantContextInput, opts: { db?: Db; tx?: Tx }, fn: (tx: Tx) => Promise<T>) {
  return opts.tx ? fn(opts.tx) : withTenant(ctx, fn, { db: opts.db });
}

/** Serialize calendar mutations without requiring UPDATE privileges on the tenant row. */
async function lockCalendar(tx: Tx) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('appointments:' || app_tenant_id()::text, 0))`
  );
}

async function tenantSettings(tx: Tx) {
  const [row] = await tx
    .select({ timezone: tenants.timezone, businessHours: tenants.businessHours })
    .from(tenants)
    .where(eq(tenants.id, sql`app_tenant_id()`))
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND');
  return { timezone: row.timezone, businessHours: businessHoursSchema.parse(row.businessHours) };
}

async function assertLinks(tx: Tx, contactId?: string | null, dealId?: string | null) {
  if (contactId) {
    const [row] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.id, contactId), isNull(contacts.deletedAt)))
      .limit(1);
    if (!row) throw new ValidationError({ contactId: ['not_found'] });
  }
  if (dealId) {
    const [row] = await tx
      .select({ id: deals.id })
      .from(deals)
      .where(and(eq(deals.id, dealId), isNull(deals.deletedAt)))
      .limit(1);
    if (!row) throw new ValidationError({ dealId: ['not_found'] });
  }
}

/** Throws unless [startsAt, endsAt) sits inside the tenant's business hours. Same rule as booking. */
export async function assertInsideBusinessHours(tx: Tx, startsAt: Date, endsAt: Date) {
  const settings = await tenantSettings(tx);
  const inside = availableSlots({
    hours: settings.businessHours,
    timezone: settings.timezone,
    from: startsAt,
    to: endsAt,
    durationMinutes: (endsAt.getTime() - startsAt.getTime()) / 60000,
    slotMinutes: 1
  });
  if (!inside.some((at) => at.getTime() === startsAt.getTime()))
    throw new ValidationError({ startsAt: ['outside_business_hours'] });
}

export async function listAvailableSlots(
  ctx: TenantContextInput,
  input: AvailabilityInput,
  opts: { db?: Db; tx?: Tx } = {}
) {
  const v = parseInput(availabilityInputSchema, input);
  return run(ctx, opts, async (tx) => {
    const settings = await tenantSettings(tx);
    const existing = await tx
      .select({ startsAt: appointments.startsAt, endsAt: appointments.endsAt })
      .from(appointments)
      .where(
        and(
          lt(appointments.startsAt, v.to.toISOString()),
          gt(appointments.endsAt, v.from.toISOString()),
          ne(appointments.status, 'cancelled')
        )
      );
    return availableSlots({
      ...v,
      hours: settings.businessHours,
      timezone: settings.timezone,
      existing: existing.map((a) => ({
        startsAt: new Date(a.startsAt),
        endsAt: new Date(a.endsAt)
      }))
    });
  });
}

const SOURCE_BY_BOOKER = {
  alex: 'alex',
  user: 'staff',
  automation: 'api',
  client_portal: 'staff'
} as const;

/** Postgres exclusion violation: another booking holds this resource at that time. */
const isOverlap = (e: unknown) => {
  const c = e as { code?: string; cause?: { code?: string } };
  return c?.code === '23P01' || c?.cause?.code === '23P01';
};

export async function bookAppointment(
  ctx: TenantContextInput,
  input: BookAppointmentInput,
  opts: AppointmentOpts & {
    bookedBy?: 'alex' | 'user' | 'automation' | 'client_portal';
    now?: Date;
  } = {}
): Promise<Appointment> {
  const v = parseInput(appointmentInput, input);
  if (!v.serviceId && !v.endsAt) throw new ValidationError({ endsAt: ['required'] });
  if (v.endsAt && v.endsAt <= v.startsAt)
    throw new ValidationError({ endsAt: ['after_starts_at'] });
  try {
    return await run(ctx, opts, async (tx) => {
      await lockCalendar(tx);
      if (v.externalEventId) {
        const [existing] = await tx
          .select()
          .from(appointments)
          .where(eq(appointments.externalEventId, v.externalEventId))
          .limit(1);
        if (existing) return existing;
      }
      let resourceId: string;
      let endsAt: Date;
      let blocksFrom: Date;
      let blocksUntil: Date;
      if (v.serviceId) {
        const svc = await loadService(tx, v.serviceId);
        resourceId = v.resourceId ?? (await ensureDefaultResource(tx));
        const [resource] = await tx
          .select()
          .from(resources)
          .where(eq(resources.id, resourceId))
          .limit(1);
        if (!resource || !resource.active) throw new ValidationError({ resourceId: ['not_found'] });
        ({ endsAt } = await assertServiceSlot(tx, svc, resource, v.startsAt, opts.now));
        if (v.endsAt && v.endsAt.getTime() !== endsAt.getTime())
          throw new ValidationError({ endsAt: ['does_not_match_service'] });
        blocksFrom = new Date(v.startsAt.getTime() - svc.bufferBeforeMinutes * 60_000);
        blocksUntil = new Date(endsAt.getTime() + svc.bufferAfterMinutes * 60_000);
      } else {
        endsAt = v.endsAt!;
        resourceId = v.resourceId ?? (await ensureDefaultResource(tx));
        const settings = await tenantSettings(tx);
        const inside = availableSlots({
          hours: settings.businessHours,
          timezone: settings.timezone,
          from: v.startsAt,
          to: endsAt,
          durationMinutes: (endsAt.getTime() - v.startsAt.getTime()) / 60000,
          slotMinutes: 1
        });
        if (!inside.some((at) => at.getTime() === v.startsAt.getTime()))
          throw new ValidationError({ startsAt: ['outside_business_hours'] });
        blocksFrom = v.startsAt;
        blocksUntil = endsAt;
      }
      await assertLinks(tx, v.contactId, v.dealId);
      const [collision] = await tx
        .select({ id: appointments.id })
        .from(appointments)
        .where(
          and(
            eq(appointments.resourceId, resourceId),
            ne(appointments.status, 'cancelled'),
            lt(appointments.blocksFrom, blocksUntil.toISOString()),
            gt(appointments.blocksUntil, blocksFrom.toISOString())
          )
        )
        .limit(1);
      if (collision) throw new AppError('CONFLICT', { message: 'slot_taken' });
      const booker = opts.bookedBy ?? 'alex';
      const [row] = await tx
        .insert(appointments)
        .values({
          tenantId: sql`app_tenant_id()` as unknown as string,
          contactId: v.contactId ?? null,
          dealId: v.dealId ?? null,
          startsAt: v.startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          resourceId,
          serviceId: v.serviceId ?? null,
          blocksFrom: blocksFrom.toISOString(),
          blocksUntil: blocksUntil.toISOString(),
          source: v.source ?? SOURCE_BY_BOOKER[booker],
          address: v.address,
          notes: v.notes ?? null,
          externalEventId: v.externalEventId ?? null,
          bookedBy: booker,
          createdBy: ctx.userId ?? null
        })
        .returning();
      await recordActivity(tx, {
        contactId: row.contactId,
        dealId: row.dealId,
        type: 'appointment',
        refTable: 'appointments',
        refId: row.id,
        summary: 'Appointment booked',
        actor: { type: 'alex' }
      });
      await audit(tx, {
        action: 'appointment.create',
        entity: 'appointment',
        entityId: row.id,
        after: { startsAt: row.startsAt, endsAt: row.endsAt, bookedBy: row.bookedBy }
      });
      await emitEvent(tx, {
        name: 'appointment.booked',
        tenantId: ctx.tenantId,
        actor: { type: (opts.bookedBy === 'user' ? 'user' : 'alex') as 'alex' | 'user' },
        payload: {
          appointmentId: row.id,
          contactId: row.contactId,
          dealId: row.dealId,
          resourceId: row.resourceId,
          serviceId: row.serviceId,
          source: row.source,
          ...originTag(opts)
        }
      });
      return row;
    });
  } catch (e) {
    if (isOverlap(e)) throw new AppError('CONFLICT', { message: 'slot_taken', cause: e });
    throw e;
  }
}

export async function updateAppointment(
  ctx: TenantContextInput,
  id: string,
  patch: {
    startsAt?: Date;
    endsAt?: Date;
    status?: z.input<typeof appointmentStatusSchema>;
    notes?: string | null;
  },
  opts: AppointmentOpts & {
    now?: Date;
    /**
     * SPEC-2-04 optimistic concurrency: the `updatedAt` the caller last saw. When the row has changed
     * since, the update is refused with CONFLICT `stale_version` so two staff never overwrite each
     * other silently. Compared in Postgres so microseconds survive the round trip.
     */
    expectedUpdatedAt?: string;
  } = {}
): Promise<Appointment> {
  parseInput(uuidSchema, id);
  if (opts.expectedUpdatedAt !== undefined && Number.isNaN(Date.parse(opts.expectedUpdatedAt)))
    throw new ValidationError({ expectedUpdatedAt: ['invalid'] });
  const v = parseInput(
    z
      .object({
        startsAt: isoDate.optional(),
        endsAt: isoDate.optional(),
        status: appointmentStatusSchema.optional(),
        notes: z.string().trim().max(20000).nullable().optional()
      })
      .strict(),
    patch
  );
  return run(ctx, opts, async (tx) => {
    await lockCalendar(tx);
    const [before] = await tx
      .select()
      .from(appointments)
      .where(eq(appointments.id, id))
      .for('update')
      .limit(1);
    if (!before) throw new AppError('NOT_FOUND');
    if (opts.expectedUpdatedAt !== undefined) {
      const [same] = await tx
        .select({ id: appointments.id })
        .from(appointments)
        .where(
          and(
            eq(appointments.id, id),
            sql`${appointments.updatedAt} = ${opts.expectedUpdatedAt}::timestamptz`
          )
        )
        .limit(1);
      if (!same) throw new AppError('CONFLICT', { message: 'stale_version' });
    }
    const startsAt = v.startsAt ?? new Date(before.startsAt);
    const endsAt = v.endsAt ?? new Date(before.endsAt);
    if (endsAt <= startsAt) throw new ValidationError({ endsAt: ['after_starts_at'] });
    // SPEC-2-06: a future visit cannot be a no-show.
    if (
      v.status === 'no_show' &&
      before.status !== 'no_show' &&
      startsAt > (opts.now ?? new Date())
    )
      throw new ValidationError({ status: ['future_appointment'] });
    const blocksFrom = new Date(
      startsAt.getTime() -
        (new Date(before.startsAt).getTime() - new Date(before.blocksFrom).getTime())
    );
    const blocksUntil = new Date(
      endsAt.getTime() +
        (new Date(before.blocksUntil).getTime() - new Date(before.endsAt).getTime())
    );
    if (v.startsAt || v.endsAt) {
      const collision = await tx
        .select({ id: appointments.id })
        .from(appointments)
        .where(
          and(
            ne(appointments.id, id),
            eq(appointments.resourceId, before.resourceId),
            ne(appointments.status, 'cancelled'),
            lt(appointments.blocksFrom, blocksUntil.toISOString()),
            gt(appointments.blocksUntil, blocksFrom.toISOString())
          )
        )
        .limit(1);
      if (collision.length) throw new AppError('CONFLICT', { message: 'slot_taken' });
    }
    const [after] = await tx
      .update(appointments)
      .set({
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        blocksFrom: blocksFrom.toISOString(),
        blocksUntil: blocksUntil.toISOString(),
        ...(v.status !== undefined ? { status: v.status } : {}),
        ...(v.notes !== undefined ? { notes: v.notes } : {}),
        updatedAt: sql`now()`
      })
      .where(eq(appointments.id, id))
      .returning();
    await audit(tx, {
      action: v.status === 'cancelled' ? 'appointment.cancel' : 'appointment.update',
      entity: 'appointment',
      entityId: id,
      before: { startsAt: before.startsAt, endsAt: before.endsAt, status: before.status },
      after: { startsAt: after.startsAt, endsAt: after.endsAt, status: after.status }
    });
    await emitEvent(tx, {
      name: `appointment.${v.status === 'cancelled' ? 'cancelled' : 'updated'}`,
      tenantId: ctx.tenantId,
      actor: { type: 'user', id: ctx.userId },
      payload: {
        appointmentId: id,
        resourceId: after.resourceId,
        serviceId: after.serviceId,
        source: after.source,
        status: after.status,
        rescheduled:
          new Date(before.startsAt).getTime() !== new Date(after.startsAt).getTime() ||
          new Date(before.endsAt).getTime() !== new Date(after.endsAt).getTime(),
        ...originTag(opts)
      }
    });
    // T4-A2 (SPEC-4-S1-02 catalog): marking a visit a no-show also emits `appointment.no_show`, once per
    // change into that status, so a recovery recipe can start from it. `appointment.updated` still fires.
    if (after.status === 'no_show' && before.status !== 'no_show') {
      await emitEvent(tx, {
        name: 'appointment.no_show',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: {
          appointmentId: id,
          resourceId: after.resourceId,
          serviceId: after.serviceId,
          source: after.source,
          ...originTag(opts)
        }
      });
    }
    return after;
  });
}

export function cancelAppointment(ctx: TenantContextInput, id: string, opts: AppointmentOpts = {}) {
  return updateAppointment(ctx, id, { status: 'cancelled' }, opts);
}

export async function listAppointments(
  ctx: TenantContextInput,
  from: Date,
  to: Date,
  opts: { db?: Db; tx?: Tx } = {}
) {
  if (!(from < to)) throw new ValidationError({ range: ['invalid'] });
  return run(ctx, opts, (tx) =>
    tx
      .select({
        appointment: appointments,
        contactName: sql<
          string | null
        >`nullif(btrim(concat_ws(' ', ${contacts.firstName}, ${contacts.lastName})), '')`
      })
      .from(appointments)
      .leftJoin(contacts, eq(contacts.id, appointments.contactId))
      .where(
        and(
          lt(appointments.startsAt, to.toISOString()),
          gt(appointments.endsAt, from.toISOString()),
          ne(appointments.status, 'cancelled')
        )
      )
      .orderBy(appointments.startsAt)
  );
}

export { type BusinessHours };
