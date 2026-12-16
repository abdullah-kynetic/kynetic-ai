import { createHash, randomBytes } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import { appointments, bookingLinks, contacts, services, tenants } from '../db/schema';
import { AppError } from '../errors';
import { withSystem, withTenant } from '../tenancy';
import { updateAppointment } from './service';

// SPEC-2-03 booking links. The raw token exists only in the message that carries it; the database
// holds a sha-256 hash. Looking a link up never changes anything (SPEC-2-03-A6): only `applyLinkAction`
// does, and a repeat of the same action is a success view.

export const hashToken = (token: string) => createHash('sha256').update(token).digest('base64url');
export const LINK_DAYS = { manage: null, rebook: 14 } as const;

/** Creates a link in the caller's tenant transaction and returns the raw token. */
export async function createBookingLink(
  tx: Tx,
  input: { appointmentId: string; purpose: 'manage' | 'rebook'; expiresAt: Date }
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await tx.insert(bookingLinks).values({
    tenantId: sql`app_tenant_id()` as unknown as string,
    appointmentId: input.appointmentId,
    purpose: input.purpose,
    tokenHash: hashToken(token),
    expiresAt: input.expiresAt.toISOString()
  });
  return token;
}

/** Revokes the open links of an appointment (a reschedule issues a new one). */
export async function revokeBookingLinks(
  tx: Tx,
  appointmentId: string,
  purpose?: 'manage' | 'rebook'
) {
  await tx
    .update(bookingLinks)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(bookingLinks.appointmentId, appointmentId),
        isNull(bookingLinks.revokedAt),
        purpose ? eq(bookingLinks.purpose, purpose) : undefined
      )
    );
}

type Resolved = {
  tenantId: string;
  appointmentId: string;
  linkId: string;
  purpose: 'manage' | 'rebook';
};

async function resolve(token: string, db?: Db, now = new Date()): Promise<Resolved | null> {
  const rows = (await withSystem(
    (tx) =>
      tx.execute(
        sql`select * from public_resolve_booking_link(${hashToken(token)}, ${now.toISOString()}::timestamptz)`
      ),
    { db }
  )) as unknown as {
    tenant_id: string;
    appointment_id: string;
    link_id: string;
    purpose: 'manage' | 'rebook';
  }[];
  const r = rows[0];
  return r
    ? {
        tenantId: r.tenant_id,
        appointmentId: r.appointment_id,
        linkId: r.link_id,
        purpose: r.purpose
      }
    : null;
}

export type LinkView = {
  purpose: 'manage' | 'rebook';
  businessName: string;
  serviceName: string | null;
  serviceSlug: string | null;
  startsAt: string;
  status: string;
  /** Rebook only: the one contact's first name, so the page can prefill. */
  prefill?: { firstName: string };
};

/** Read-only. Unknown, expired and revoked tokens are indistinguishable (returns null). */
export async function getLinkView(
  token: string,
  opts: { db?: Db; now?: Date } = {}
): Promise<LinkView | null> {
  const r = await resolve(token, opts.db, opts.now);
  if (!r) return null;
  return withTenant(
    { tenantId: r.tenantId, role: 'system' },
    async (tx) => {
      const [row] = await tx
        .select({
          startsAt: appointments.startsAt,
          status: appointments.status,
          business: tenants.name,
          serviceName: services.name,
          serviceSlug: services.slug,
          firstName: contacts.firstName
        })
        .from(appointments)
        .innerJoin(tenants, eq(tenants.id, appointments.tenantId))
        .leftJoin(services, eq(services.id, appointments.serviceId))
        .leftJoin(contacts, eq(contacts.id, appointments.contactId))
        .where(eq(appointments.id, r.appointmentId))
        .limit(1);
      if (!row) return null;
      return {
        purpose: r.purpose,
        businessName: row.business,
        serviceName: row.serviceName,
        serviceSlug: row.serviceSlug,
        startsAt: new Date(row.startsAt).toISOString(),
        status: row.status,
        ...(r.purpose === 'rebook' ? { prefill: { firstName: row.firstName ?? '' } } : {})
      } satisfies LinkView;
    },
    { db: opts.db }
  );
}

/** The confirmed POST: cancels the appointment. A second call returns the same success view. */
export async function applyLinkAction(
  token: string,
  action: 'cancel',
  opts: { db?: Db; now?: Date } = {}
): Promise<LinkView> {
  const r = await resolve(token, opts.db, opts.now);
  if (!r || r.purpose !== 'manage' || action !== 'cancel') throw new AppError('NOT_FOUND');
  const ctx = { tenantId: r.tenantId, role: 'system' as const };
  const before = await getLinkView(token, opts);
  if (before && before.status !== 'cancelled') {
    await updateAppointment(ctx, r.appointmentId, { status: 'cancelled' }, { db: opts.db });
  }
  await withTenant(
    ctx,
    (tx) =>
      tx
        .update(bookingLinks)
        .set({ lastUsedAt: sql`now()`, useCount: sql`${bookingLinks.useCount} + 1` })
        .where(eq(bookingLinks.id, r.linkId)),
    { db: opts.db }
  );
  const after = await getLinkView(token, opts);
  if (!after) throw new AppError('NOT_FOUND');
  return after;
}
