import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { hashToken } from '../appointments/booking-links';
import type { Db } from '../db/client';
import { appointments, bookingLinks, services } from '../db/schema';
import { AppError } from '../errors';
import { withSystem, withTenant, type TenantContextInput } from '../tenancy';
import { intakeQuestionsSchema } from './schema';
import type { PublicService } from './service';

// SPEC-2-11. The scope and close call is a non-public service. A person sends the prospect a link; the
// link is the only way to book it. The token is random, only its hash is stored, and it expires.

export const CLOSE_LINK_DAYS = 14;
const CLOSE_ROLES = new Set(['owner', 'admin', 'manager']);

/** Staff action. Returns the raw token once; the caller hands the URL to the prospect by phone or in person. */
export async function createCloseLink(
  ctx: TenantContextInput,
  input: { appointmentId: string; serviceId: string },
  opts: { db?: Db; now?: Date } = {}
): Promise<string> {
  if (!CLOSE_ROLES.has(ctx.role as string)) throw new AppError('FORBIDDEN');
  const now = opts.now ?? new Date();
  const token = randomBytes(32).toString('base64url');
  await withTenant(
    ctx,
    async (tx) => {
      const [appt] = await tx
        .select({ id: appointments.id })
        .from(appointments)
        .where(eq(appointments.id, input.appointmentId))
        .limit(1);
      const [svc] = await tx
        .select({ id: services.id })
        .from(services)
        .where(
          and(
            eq(services.id, input.serviceId),
            eq(services.public, false),
            eq(services.active, true)
          )
        )
        .limit(1);
      if (!appt || !svc) throw new AppError('NOT_FOUND');
      await tx.insert(bookingLinks).values({
        tenantId: sql`app_tenant_id()` as unknown as string,
        appointmentId: input.appointmentId,
        serviceId: input.serviceId,
        purpose: 'close',
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + CLOSE_LINK_DAYS * 86_400_000).toISOString()
      });
    },
    { db: opts.db }
  );
  return token;
}

/** The one service a valid close link opens for this business, or null. Unknown, expired and wrong-business all look the same. */
export async function resolveCloseService(
  tenantId: string,
  token: string | undefined,
  opts: { db?: Db; now?: Date } = {}
): Promise<PublicService | null> {
  if (!token || token.length < 20 || token.length > 100) return null;
  const now = opts.now ?? new Date();
  const rows = (await withSystem(
    (tx) =>
      tx.execute(
        sql`select * from public_resolve_booking_link(${hashToken(token)}, ${now.toISOString()}::timestamptz)`
      ),
    { db: opts.db }
  )) as unknown as { tenant_id: string; link_id: string; purpose: string }[];
  const link = rows[0];
  if (!link || link.purpose !== 'close' || link.tenant_id !== tenantId) return null;
  return withTenant(
    { tenantId, role: 'system' },
    async (tx) => {
      const [l] = await tx
        .select({ serviceId: bookingLinks.serviceId })
        .from(bookingLinks)
        .where(eq(bookingLinks.id, link.link_id))
        .limit(1);
      if (!l?.serviceId) return null;
      const [s] = await tx
        .select()
        .from(services)
        .where(and(eq(services.id, l.serviceId), eq(services.active, true)))
        .limit(1);
      if (!s) return null;
      return {
        id: s.id,
        slug: s.slug,
        name: s.name,
        description: s.description,
        durationMinutes: s.durationMinutes,
        intakeQuestions: intakeQuestionsSchema.catch([]).parse(s.intakeQuestions)
      };
    },
    { db: opts.db }
  );
}
