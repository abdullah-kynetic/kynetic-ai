import { createHmac } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { bookAppointment, listServiceSlots } from '../appointments';
import { recordConsent } from '../consent';
import { getDb, type Db } from '../db/client';
import { bookingSubmissions, contacts } from '../db/schema';
import { getEnv } from '../env';
import { AppError, RateLimitedError } from '../errors';
import { emitEvent } from '../events';
import { resolveHost } from '../hosts';
import { resolveCloseService } from './close-link';
import { consumeRateLimit, type RateLimitRule } from '../security/rate-limit';
import { withSystem, withTenant } from '../tenancy';
import {
  bookInputSchema,
  intakeQuestionsSchema,
  validateBooking,
  type BookInput,
  type FieldErrors,
  type IntakeQuestion
} from './schema';

export const BOOKING_IP_RULE: RateLimitRule = { name: 'booking_ip', limit: 5, windowSeconds: 3600 };
export const BOOKING_CONTACT_RULE: RateLimitRule = {
  name: 'booking_contact',
  limit: 3,
  windowSeconds: 86_400
};
export const SLOTS_IP_RULE: RateLimitRule = { name: 'booking_slots', limit: 30, windowSeconds: 60 };
export const PAGE_IP_RULE: RateLimitRule = { name: 'booking_page', limit: 120, windowSeconds: 60 };
const CONSENT_VERSION = 'booking-page-v1';

export type PublicService = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  intakeQuestions: IntakeQuestion[];
};
/** What the browser may see. The tenant id stays on the server. */
export type PublicPage = {
  tenantId: string;
  slug: string;
  name: string;
  logoUrl: string | null;
  primaryColor: string | null;
  timezone: string;
  phone: string | null;
  headline: string | null;
  intro: string | null;
  confirmationText: string | null;
  showPhone: boolean;
  requirePhone: boolean;
  smsConsentText: string;
  services: PublicService[];
};

export function publicBookingEnabled(): boolean {
  return getEnv().BOOKING_PUBLIC_ENABLED === true;
}

type Row = {
  tenant_id: string;
  name: string;
  logo_url: string | null;
  primary_color: string | null;
  timezone: string;
  transfer_number_e164: string | null;
  headline: string | null;
  intro: string | null;
  confirmation_text: string | null;
  show_phone: boolean;
  require_phone: boolean;
  sms_consent_text: string;
  services: (Omit<PublicService, 'intakeQuestions'> & { intakeQuestions: unknown })[];
};

/** Resolves a page by slug, or by a mapped host. Null for anything unknown, off or suspended. */
export async function loadPublicPage(
  by: { slug?: string; host?: string; closeToken?: string },
  opts: { db?: Db } = {}
): Promise<PublicPage | null> {
  if (!publicBookingEnabled()) return null;
  let tenantId: string | null = null;
  if (by.host) {
    const hit = await resolveHost(by.host, opts);
    if (!hit) return null;
    tenantId = hit.tenantId;
  }
  const slug = by.slug ?? '';
  if (!tenantId && !/^[a-z0-9-]{3,40}$/.test(slug)) return null;
  const rows = (await withSystem(
    (tx) => tx.execute(sql`select * from public_resolve_page(${slug}, ${tenantId}::uuid)`),
    opts
  )) as unknown as Row[];
  const r = rows[0];
  if (!r) return null;
  const close = await resolveCloseService(r.tenant_id, by.closeToken, opts);
  return {
    tenantId: r.tenant_id,
    slug,
    name: r.name,
    logoUrl: r.logo_url,
    primaryColor: r.primary_color,
    timezone: r.timezone,
    phone: r.transfer_number_e164,
    headline: r.headline,
    intro: r.intro,
    confirmationText: r.confirmation_text,
    showPhone: r.show_phone,
    requirePhone: r.require_phone,
    smsConsentText: r.sms_consent_text,
    // A valid close link adds exactly one non-public service for this visitor.
    services: [
      ...r.services.map((s) => ({
        ...s,
        intakeQuestions: intakeQuestionsSchema.catch([]).parse(s.intakeQuestions)
      })),
      ...(close && !r.services.some((s) => s.id === close.id) ? [close] : [])
    ]
  };
}

/** Open start times for one public service. Start times only: no customer or appointment data. */
export async function publicSlots(
  page: PublicPage,
  serviceId: string,
  from: Date,
  to: Date,
  opts: { db?: Db; now?: Date } = {}
): Promise<string[]> {
  if (!page.services.some((s) => s.id === serviceId)) throw new AppError('NOT_FOUND');
  const slots = await listServiceSlots(
    { tenantId: page.tenantId, role: 'system' },
    { serviceId, from, to },
    opts
  );
  return [...new Set(slots.map((s) => s.startsAt.toISOString()))];
}

const hash = (value: string) =>
  createHmac('sha256', getEnv().BETTER_AUTH_SECRET ?? 'booking-dev')
    .update(value)
    .digest('hex');

export type BookResult =
  | { ok: true; status: 'booked'; startsAt: string; serviceName: string }
  | { ok: false; status: 'invalid'; errors: FieldErrors }
  | { ok: false; status: 'slot_taken'; nextSlots: string[] };

async function record(
  tenantId: string,
  v: { key: string; ip: string; ua: string; outcome: string; contactId?: string; apptId?: string },
  db?: Db
) {
  await withTenant(
    { tenantId, role: 'system' },
    (tx) =>
      tx
        .insert(bookingSubmissions)
        .values({
          tenantId,
          idempotencyKey: v.key,
          contactId: v.contactId ?? null,
          appointmentId: v.apptId ?? null,
          ipHash: hash(v.ip),
          userAgentHash: hash(v.ua),
          outcome: v.outcome
        })
        .onConflictDoNothing(),
    { db }
  );
}

/** Submit a booking. The honeypot, limits, consent and the slot check all run here, never in the browser. */
export async function submitBooking(
  raw: unknown,
  meta: { ip: string; userAgent: string },
  opts: { db?: Db; now?: Date } = {}
): Promise<BookResult> {
  const db = opts.db ?? getDb();
  const now = opts.now ?? new Date();
  const parsed = bookInputSchema.safeParse(raw);
  if (!parsed.success)
    return { ok: false, status: 'invalid', errors: { form: 'Check the form and try again.' } };
  const input: BookInput = parsed.data;
  const page = await loadPublicPage(
    { slug: input.tenantSlug, closeToken: input.closeToken },
    { db }
  );
  if (!page) throw new AppError('NOT_FOUND');
  const svc = page.services.find((s) => s.id === input.serviceId);
  if (!svc) throw new AppError('NOT_FOUND');
  const tenantId = page.tenantId;

  const ipHit = await consumeRateLimit(db, BOOKING_IP_RULE, `${tenantId}:${meta.ip}`, now);
  if (!ipHit.allowed) {
    await record(
      tenantId,
      { key: input.idempotencyKey, ip: meta.ip, ua: meta.userAgent, outcome: 'rate_limited' },
      db
    );
    throw new RateLimitedError(ipHit.retryAfterSeconds);
  }

  if (input.website) {
    // Honeypot: look like a success, create nothing.
    await record(
      tenantId,
      { key: input.idempotencyKey, ip: meta.ip, ua: meta.userAgent, outcome: 'rejected_spam' },
      db
    );
    return {
      ok: true,
      status: 'booked',
      startsAt: input.startsAt.toISOString(),
      serviceName: svc.name
    };
  }

  // Same key twice returns the first result without booking again.
  const first = await withTenant(
    { tenantId, role: 'system' },
    (tx) =>
      tx
        .select()
        .from(bookingSubmissions)
        .where(eq(bookingSubmissions.idempotencyKey, input.idempotencyKey))
        .limit(1),
    { db }
  );
  if (first[0]?.outcome === 'booked')
    return {
      ok: true,
      status: 'booked',
      startsAt: input.startsAt.toISOString(),
      serviceName: svc.name
    };

  const { errors, phone, email } = validateBooking(input, svc.intakeQuestions, page);
  if (Object.keys(errors).length) {
    await record(
      tenantId,
      {
        key: `${input.idempotencyKey}:i`.slice(0, 64),
        ip: meta.ip,
        ua: meta.userAgent,
        outcome: 'invalid'
      },
      db
    );
    return { ok: false, status: 'invalid', errors };
  }
  for (const who of [phone, email?.toLowerCase()].filter(Boolean) as string[]) {
    const hit = await consumeRateLimit(db, BOOKING_CONTACT_RULE, `${tenantId}:${who}`, now);
    if (!hit.allowed) throw new RateLimitedError(hit.retryAfterSeconds);
  }

  // The slot must be one the engine offers right now; the resource comes from it, never from the browser.
  const windowEnd = new Date(input.startsAt.getTime() + (svc.durationMinutes + 1) * 60_000);
  const offered = await listServiceSlots(
    { tenantId, role: 'system' },
    { serviceId: svc.id, from: input.startsAt, to: windowEnd },
    { db, now }
  );
  const slot = offered.find((s) => s.startsAt.getTime() === input.startsAt.getTime());
  const taken = async (): Promise<BookResult> => {
    await record(
      tenantId,
      { key: input.idempotencyKey, ip: meta.ip, ua: meta.userAgent, outcome: 'conflict' },
      db
    );
    const next = await publicSlots(page, svc.id, now, new Date(now.getTime() + 14 * 86_400_000), {
      db,
      now
    });
    return { ok: false, status: 'slot_taken', nextSlots: next.slice(0, 6) };
  };
  if (!slot) return taken();

  try {
    await withTenant(
      { tenantId, role: 'system' },
      async (tx) => {
        const match = [
          phone ? sql`${phone} = ANY(${contacts.phones})` : undefined,
          email ? sql`${email} = ANY(${contacts.emails})` : undefined
        ].filter((c) => c !== undefined);
        const [existing] = await tx
          .select({ id: contacts.id })
          .from(contacts)
          .where(
            and(
              isNull(contacts.deletedAt),
              isNull(contacts.mergedIntoId),
              sql`(${sql.join(match, sql` or `)})`
            )
          )
          .limit(1);
        let contactId = existing?.id;
        if (!contactId) {
          const [first, ...rest] = input.name.split(/\s+/);
          const [created] = await tx
            .insert(contacts)
            .values({
              tenantId,
              firstName: first ?? input.name,
              lastName: rest.join(' ') || null,
              primaryPhoneE164: phone,
              primaryEmail: email,
              phones: phone ? [phone] : [],
              emails: email ? [email] : [],
              timezone: page.timezone,
              source: 'booking_page',
              status: 'new'
            })
            .returning({ id: contacts.id });
          contactId = created!.id;
          await emitEvent(tx, {
            name: 'lead.created',
            tenantId,
            actor: { type: 'system' },
            payload: { contactId, source: 'booking_page' }
          });
        }
        const answered = svc.intakeQuestions
          .map((q) => [q.label, (input.answers[q.id] ?? '').trim()] as const)
          .filter(([, a]) => a);
        const appt = await bookAppointment(
          { tenantId, role: 'system' },
          {
            contactId,
            startsAt: input.startsAt,
            serviceId: svc.id,
            resourceId: slot.resourceId,
            source: 'public_page',
            notes: answered.length
              ? answered
                  .map(([q, a]) => `${q}: ${a}`)
                  .join('\n')
                  .slice(0, 2000)
              : null
          },
          { tx, bookedBy: 'automation', now }
        );
        if (input.smsConsent && phone)
          await recordConsent(
            { tenantId, role: 'system' },
            {
              contactId,
              channel: 'sms',
              source: 'booking_page',
              capturedText: page.smsConsentText,
              wordingVersion: CONSENT_VERSION
            },
            { tx }
          );
        await tx
          .insert(bookingSubmissions)
          .values({
            tenantId,
            idempotencyKey: input.idempotencyKey,
            contactId,
            appointmentId: appt.id,
            ipHash: hash(meta.ip),
            userAgentHash: hash(meta.userAgent),
            outcome: 'booked'
          })
          .onConflictDoUpdate({
            target: [bookingSubmissions.tenantId, bookingSubmissions.idempotencyKey],
            set: { outcome: 'booked', contactId, appointmentId: appt.id }
          });
        await emitEvent(tx, {
          name: 'booking.submitted',
          tenantId,
          actor: { type: 'system' },
          payload: { appointmentId: appt.id, outcome: 'booked' }
        });
      },
      { db }
    );
  } catch (e) {
    if (e instanceof AppError && e.code === 'CONFLICT') return taken();
    throw e;
  }
  return {
    ok: true,
    status: 'booked',
    startsAt: input.startsAt.toISOString(),
    serviceName: svc.name
  };
}
