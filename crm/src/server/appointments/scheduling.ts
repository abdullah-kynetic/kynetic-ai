import { and, asc, eq, gt, inArray, lt, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db, Tx } from '../db/client';
import {
  appointments,
  availabilityExceptions,
  availabilityRules,
  resources,
  serviceResources,
  services,
  tenants
} from '../db/schema';
import { AppError, ValidationError } from '../errors';
import { businessHoursSchema } from '../settings/hours';
import { withTenant, type TenantContextInput } from '../tenancy';
import { parseInput, uuidSchema } from '../validation';
import { busyBlocksForResource } from '../external-calendar/busy';
import { computeSlots, slotFits, type EngineInput } from './availability-engine';

// SPEC-2-01: database side of the availability engine.

export const MAX_RANGE_DAYS = 31;
export const slotQuerySchema = z
  .object({
    serviceId: uuidSchema,
    resourceId: uuidSchema.optional(),
    from: z.coerce.date(),
    to: z.coerce.date()
  })
  .strict();
export type SlotQuery = z.input<typeof slotQuerySchema>;
export type ServiceSlot = { startsAt: Date; endsAt: Date; resourceId: string };

export type ServiceRow = typeof services.$inferSelect;

/** The tenant's first active resource, created on demand for tenants made after migration 1140. */
export async function ensureDefaultResource(tx: Tx): Promise<string> {
  const [row] = await tx
    .select({ id: resources.id })
    .from(resources)
    .where(eq(resources.active, true))
    .orderBy(asc(resources.createdAt))
    .limit(1);
  if (row) return row.id;
  const [made] = await tx
    .insert(resources)
    .values({
      tenantId: sql`app_tenant_id()` as unknown as string,
      kind: 'calendar',
      name: 'Main calendar'
    })
    .onConflictDoUpdate({
      target: [resources.tenantId, resources.name],
      set: { active: true }
    })
    .returning({ id: resources.id });
  return made.id;
}

export async function loadService(tx: Tx, serviceId: string): Promise<ServiceRow> {
  const [svc] = await tx.select().from(services).where(eq(services.id, serviceId)).limit(1);
  if (!svc || !svc.active) throw new AppError('NOT_FOUND');
  return svc;
}

async function tenantBasics(tx: Tx) {
  const [t] = await tx
    .select({ timezone: tenants.timezone, businessHours: tenants.businessHours })
    .from(tenants)
    .where(eq(tenants.id, sql`app_tenant_id()`))
    .limit(1);
  if (!t) throw new AppError('NOT_FOUND');
  return { timezone: t.timezone, hours: businessHoursSchema.parse(t.businessHours) };
}

/** Resources that offer a service. A service with no explicit links is offered by every active resource. */
export async function resourcesForService(tx: Tx, serviceId: string, only?: string) {
  const linked = await tx
    .select({ id: serviceResources.resourceId })
    .from(serviceResources)
    .where(eq(serviceResources.serviceId, serviceId));
  const base = tx.select().from(resources);
  const rows = await base.where(
    and(
      eq(resources.active, true),
      linked.length
        ? inArray(
            resources.id,
            linked.map((l) => l.id)
          )
        : undefined,
      only ? eq(resources.id, only) : undefined
    )
  );
  return rows;
}

/** Builds the engine input for one resource over a window (existing bookings padded by a day). */
export async function engineInputFor(
  tx: Tx,
  svc: ServiceRow,
  resource: typeof resources.$inferSelect,
  win: { from: Date; to: Date; now: Date }
): Promise<EngineInput> {
  const tenant = await tenantBasics(tx);
  const pad = 86_400_000;
  const padded = {
    from: new Date(win.from.getTime() - pad),
    to: new Date(win.to.getTime() + pad)
  };
  const [rules, exceptions, existing, busy] = await Promise.all([
    tx.select().from(availabilityRules).where(eq(availabilityRules.resourceId, resource.id)),
    tx
      .select()
      .from(availabilityExceptions)
      .where(
        sql`(${availabilityExceptions.resourceId} is null or ${availabilityExceptions.resourceId} = ${resource.id})`
      ),
    tx
      .select({ f: appointments.blocksFrom, u: appointments.blocksUntil })
      .from(appointments)
      .where(
        and(
          eq(appointments.resourceId, resource.id),
          ne(appointments.status, 'cancelled'),
          lt(appointments.blocksFrom, new Date(win.to.getTime() + pad).toISOString()),
          gt(appointments.blocksUntil, new Date(win.from.getTime() - pad).toISOString())
        )
      ),
    // SPEC-2-05: busy time from a connected staff calendar blocks slots but is never an appointment.
    busyBlocksForResource(tx, resource.id, padded)
  ]);
  return {
    now: win.now,
    from: win.from,
    to: win.to,
    timezone: resource.timezone ?? tenant.timezone,
    tenantHours: tenant.hours,
    resourceId: resource.id,
    service: {
      durationMinutes: svc.durationMinutes,
      bufferBeforeMinutes: svc.bufferBeforeMinutes,
      bufferAfterMinutes: svc.bufferAfterMinutes,
      slotStepMinutes: svc.slotStepMinutes,
      minNoticeMinutes: svc.minNoticeMinutes,
      maxHorizonDays: svc.maxHorizonDays
    },
    rules: rules.map((r) => ({
      weekday: r.weekday,
      startTime: r.startTime,
      endTime: r.endTime,
      effectiveFrom: r.effectiveFrom,
      effectiveTo: r.effectiveTo
    })),
    exceptions: exceptions.map((e) => ({
      resourceId: e.resourceId,
      onDate: e.onDate,
      kind: e.kind as 'closed' | 'custom',
      startTime: e.startTime,
      endTime: e.endTime
    })),
    existing: [
      ...existing.map((e) => ({ blocksFrom: new Date(e.f), blocksUntil: new Date(e.u) })),
      ...busy
    ]
  };
}

/** Throws unless a visit for `svc` can start at `startsAt` on this resource (hours, notice, conflicts). */
export async function assertServiceSlot(
  tx: Tx,
  svc: ServiceRow,
  resource: typeof resources.$inferSelect,
  startsAt: Date,
  now = new Date(),
  ignoreAppointmentId?: string
) {
  const endsAt = new Date(startsAt.getTime() + svc.durationMinutes * 60_000);
  const input = await engineInputFor(tx, svc, resource, { from: startsAt, to: endsAt, now });
  if (ignoreAppointmentId) {
    // reschedules ignore their own old block
    const [own] = await tx
      .select({ f: appointments.blocksFrom, u: appointments.blocksUntil })
      .from(appointments)
      .where(eq(appointments.id, ignoreAppointmentId))
      .limit(1);
    if (own)
      input.existing = input.existing.filter(
        (e) =>
          !(
            e.blocksFrom.getTime() === new Date(own.f).getTime() &&
            e.blocksUntil.getTime() === new Date(own.u).getTime()
          )
      );
  }
  if (!slotFits({ ...input, existing: [] }, startsAt))
    throw new ValidationError({ startsAt: ['slot_unavailable'] });
  if (!slotFits(input, startsAt)) throw new AppError('CONFLICT', { message: 'slot_taken' });
  return { endsAt };
}

export async function listServiceSlots(
  ctx: TenantContextInput,
  query: SlotQuery,
  opts: { db?: Db; tx?: Tx; now?: Date } = {}
): Promise<ServiceSlot[]> {
  const q = parseInput(slotQuerySchema, query);
  if (!(q.from < q.to) || q.to.getTime() - q.from.getTime() > MAX_RANGE_DAYS * 86_400_000)
    throw new ValidationError({ range: ['invalid'] });
  const fn = async (tx: Tx) => {
    const svc = await loadService(tx, q.serviceId);
    const rs = await resourcesForService(tx, svc.id, q.resourceId);
    if (q.resourceId && rs.length === 0) throw new AppError('NOT_FOUND');
    const now = opts.now ?? new Date();
    const out: ServiceSlot[] = [];
    for (const r of rs) {
      const input = await engineInputFor(tx, svc, r, { from: q.from, to: q.to, now });
      for (const at of computeSlots(input))
        out.push({
          startsAt: at,
          endsAt: new Date(at.getTime() + svc.durationMinutes * 60_000),
          resourceId: r.id
        });
    }
    return out.toSorted((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  };
  return opts.tx ? fn(opts.tx) : withTenant(ctx, fn, { db: opts.db });
}
