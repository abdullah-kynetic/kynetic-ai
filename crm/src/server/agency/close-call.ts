import { and, asc, eq, gte, ne } from 'drizzle-orm';
import type { StaffCaller } from '../admin/users';
import { createCloseLink } from '../booking-public/close-link';
import type { Db } from '../db/client';
import { appointments, contacts, services, tenants } from '../db/schema';
import { getEnv } from '../env';
import { AppError } from '../errors';
import { AUDIT_SERVICE_SLUG } from './audit-booked';
import { inAgency } from './index';

export const CLOSE_SERVICE_SLUG = 'close';

export type UpcomingAuditCall = { appointmentId: string; name: string; startsAt: string };

/** Audit calls on the agency calendar from now on, soonest first. Read-only. */
export async function listUpcomingAuditCalls(
  caller: StaffCaller,
  opts: { db?: Db; now?: Date } = {}
): Promise<UpcomingAuditCall[]> {
  const now = (opts.now ?? new Date()).toISOString();
  return inAgency(
    caller,
    async (tx) => {
      const rows = await tx
        .select({
          appointmentId: appointments.id,
          name: contacts.firstName,
          startsAt: appointments.startsAt
        })
        .from(appointments)
        .innerJoin(services, eq(services.id, appointments.serviceId))
        .innerJoin(contacts, eq(contacts.id, appointments.contactId))
        .where(
          and(
            eq(services.slug, AUDIT_SERVICE_SLUG),
            ne(appointments.status, 'cancelled'),
            gte(appointments.startsAt, now)
          )
        )
        .orderBy(asc(appointments.startsAt))
        .limit(50);
      return rows.map((r) => ({ ...r, startsAt: new Date(r.startsAt).toISOString() }));
    },
    opts
  );
}

/**
 * Staff button "Send close-call link". Creates the signed 14-day link for the scope-and-close call and
 * returns the URL. The portal sends nothing: a person gives it to the prospect by phone or in person.
 */
export async function createAgencyCloseLink(
  caller: StaffCaller,
  appointmentId: string,
  opts: { db?: Db; now?: Date } = {}
): Promise<{ url: string; expiresInDays: number }> {
  const { tenantId, slug, closeServiceId } = await inAgency(
    caller,
    async (tx, tenantId) => {
      const [t] = await tx
        .select({ slug: tenants.slug })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1);
      const [s] = await tx
        .select({ id: services.id })
        .from(services)
        .where(and(eq(services.slug, CLOSE_SERVICE_SLUG), eq(services.active, true)))
        .limit(1);
      if (!t || !s) throw new AppError('NOT_FOUND');
      return { tenantId, slug: t.slug, closeServiceId: s.id };
    },
    opts
  );
  const token = await createCloseLink(
    { tenantId, userId: caller.id, role: 'admin' },
    { appointmentId, serviceId: closeServiceId },
    opts
  );
  return {
    url: `${getEnv().APP_BASE_URL}/book/${slug}/${CLOSE_SERVICE_SLUG}?l=${token}`,
    expiresInDays: 14
  };
}
