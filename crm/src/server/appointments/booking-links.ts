import { createHash, randomBytes } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import { appointments, bookingLinks, contacts, services, tenants } from '../db/schema';
import { AppError } from '../errors';
import { withSystem, withTenant } from '../tenancy';
import { updateAppointment } from './service';
import { listServiceSlots } from './scheduling';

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
  endsAt: string;
  status: string;
  /** The business's own time zone, so the page shows the time the business sees. */
  timezone: string;
  logoUrl: string | null;
  /** The business's call-back number, for the "call us" copy. Null when it has none. */
  phone: string | null;
  /** True when the customer may still move or cancel it from the link (scheduled, in the future). */
  canChange: boolean;
  /** True when the page can offer new times itself (the appointment has a bookable service). */
  canReschedule: boolean;
  /** Rebook only: the one contact's first name, so the page can prefill. */
  prefill?: { firstName: string };
};

type LinkRow = {
  startsAt: string;
  endsAt: string;
  status: string;
  business: string;
  timezone: string;
  logoUrl: string | null;
  phone: string | null;
  serviceId: string | null;
  serviceName: string | null;
  serviceSlug: string | null;
  serviceActive: boolean | null;
  resourceId: string | null;
  firstName: string | null;
};

async function loadLinkRow(r: Resolved, db?: Db): Promise<LinkRow | null> {
  return withTenant(
    { tenantId: r.tenantId, role: 'system' },
    async (tx) => {
      const [row] = await tx
        .select({
          startsAt: appointments.startsAt,
          endsAt: appointments.endsAt,
          status: appointments.status,
          business: tenants.name,
          timezone: tenants.timezone,
          logoUrl: tenants.logoUrl,
          phone: tenants.transferNumberE164,
          serviceId: services.id,
          serviceName: services.name,
          serviceSlug: services.slug,
          serviceActive: services.active,
          resourceId: appointments.resourceId,
          firstName: contacts.firstName
        })
        .from(appointments)
        .innerJoin(tenants, eq(tenants.id, appointments.tenantId))
        .leftJoin(services, eq(services.id, appointments.serviceId))
        .leftJoin(contacts, eq(contacts.id, appointments.contactId))
        .where(eq(appointments.id, r.appointmentId))
        .limit(1);
      return row ?? null;
    },
    { db }
  );
}

function toView(r: Resolved, row: LinkRow, now: Date): LinkView {
  const startsAt = new Date(row.startsAt);
  const canChange =
    r.purpose === 'manage' && row.status === 'scheduled' && startsAt.getTime() > now.getTime();
  return {
    purpose: r.purpose,
    businessName: row.business,
    serviceName: row.serviceName,
    serviceSlug: row.serviceSlug,
    startsAt: startsAt.toISOString(),
    endsAt: new Date(row.endsAt).toISOString(),
    status: row.status,
    timezone: row.timezone,
    logoUrl: row.logoUrl,
    phone: row.phone,
    canChange,
    canReschedule: canChange && !!row.serviceId && row.serviceActive === true,
    ...(r.purpose === 'rebook' ? { prefill: { firstName: row.firstName ?? '' } } : {})
  };
}

/** Read-only. Unknown, expired and revoked tokens are indistinguishable (returns null). */
export async function getLinkView(
  token: string,
  opts: { db?: Db; now?: Date } = {}
): Promise<LinkView | null> {
  const r = await resolve(token, opts.db, opts.now);
  if (!r) return null;
  const row = await loadLinkRow(r, opts.db);
  return row ? toView(r, row, opts.now ?? new Date()) : null;
}

const SLOT_DAYS = 14;
const SLOT_LIMIT = 24;

/**
 * Open start times the customer can move to, from now through the next two weeks. Read-only, and
 * only for a manage link whose appointment can still change. Start times only: nothing else leaks.
 */
export async function linkSlots(
  token: string,
  opts: { db?: Db; now?: Date } = {}
): Promise<string[]> {
  const now = opts.now ?? new Date();
  const r = await resolve(token, opts.db, now);
  if (!r || r.purpose !== 'manage') throw new AppError('NOT_FOUND');
  const row = await loadLinkRow(r, opts.db);
  if (!row || !toView(r, row, now).canReschedule || !row.serviceId) throw new AppError('NOT_FOUND');
  const slots = await listServiceSlots(
    { tenantId: r.tenantId, role: 'system' },
    { serviceId: row.serviceId, from: now, to: new Date(now.getTime() + SLOT_DAYS * 86_400_000) },
    { db: opts.db, now }
  );
  const current = new Date(row.startsAt).getTime();
  return [...new Set(slots.map((s) => s.startsAt.getTime()))]
    .filter((t) => t !== current)
    .slice(0, SLOT_LIMIT)
    .map((t) => new Date(t).toISOString());
}

/**
 * The confirmed reschedule from a manage link. The new start must be one the availability engine
 * offers right now for the appointment's service; anything else is CONFLICT `slot_taken`. Asking for
 * the time it already has is a no-op success. Returns the view at the new time.
 */
export async function rescheduleByLink(
  token: string,
  startsAt: Date,
  opts: { db?: Db; now?: Date } = {}
): Promise<LinkView> {
  const now = opts.now ?? new Date();
  if (Number.isNaN(startsAt.getTime())) throw new AppError('VALIDATION_FAILED');
  const r = await resolve(token, opts.db, now);
  if (!r || r.purpose !== 'manage') throw new AppError('NOT_FOUND');
  const row = await loadLinkRow(r, opts.db);
  if (!row) throw new AppError('NOT_FOUND');
  const view = toView(r, row, now);
  if (new Date(row.startsAt).getTime() === startsAt.getTime() && row.status === 'scheduled')
    return view;
  if (!view.canReschedule || !row.serviceId) throw new AppError('NOT_FOUND');
  const offered = await listServiceSlots(
    { tenantId: r.tenantId, role: 'system' },
    {
      serviceId: row.serviceId,
      from: startsAt,
      to: new Date(startsAt.getTime() + 24 * 3_600_000)
    },
    { db: opts.db, now }
  );
  const slot = offered.find(
    (s) =>
      s.startsAt.getTime() === startsAt.getTime() &&
      (row.resourceId === null || s.resourceId === row.resourceId)
  );
  if (!slot) throw new AppError('CONFLICT', { message: 'slot_taken' });
  try {
    await updateAppointment(
      { tenantId: r.tenantId, role: 'system' },
      r.appointmentId,
      { startsAt: slot.startsAt, endsAt: slot.endsAt },
      { db: opts.db, now }
    );
  } catch (e) {
    if (e instanceof AppError && e.code === 'CONFLICT') {
      throw new AppError('CONFLICT', { message: 'slot_taken' });
    }
    throw e;
  }
  await markUsed(r, opts.db);
  return {
    ...view,
    startsAt: slot.startsAt.toISOString(),
    endsAt: slot.endsAt.toISOString()
  };
}

async function markUsed(r: Resolved, db?: Db) {
  await withTenant(
    { tenantId: r.tenantId, role: 'system' },
    (tx) =>
      tx
        .update(bookingLinks)
        .set({ lastUsedAt: sql`now()`, useCount: sql`${bookingLinks.useCount} + 1` })
        .where(eq(bookingLinks.id, r.linkId)),
    { db }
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
    // A visit that has passed, or one already marked completed or no-show, is not the customer's to cancel.
    if (!before.canChange) throw new AppError('CONFLICT', { message: 'cannot_change' });
    await updateAppointment(ctx, r.appointmentId, { status: 'cancelled' }, { db: opts.db });
  }
  await markUsed(r, opts.db);
  const after = await getLinkView(token, opts);
  if (!after) throw new AppError('NOT_FOUND');
  return after;
}
