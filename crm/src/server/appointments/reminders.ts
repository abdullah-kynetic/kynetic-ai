import { and, eq, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import type { EmailProvider } from '../adapters/email';
import type { SmsProvider } from '../adapters/sms/types';
import {
  agencyWorkspaces,
  appointmentReminders,
  appointments,
  bookingFollowupSettings,
  bookingReminderSettings,
  contacts,
  dncEntries,
  services,
  tenants
} from '../db/schema';
import type { Db, Tx } from '../db/client';
import { getEnv } from '../env';
import { emitEvent, subscribe, type EventEnvelope } from '../events';
import { registerWorker, scheduleRecurring } from '../jobs';
import { sendEmailToContact, resolveEmailProvider, getSmsProvider, sendSms } from '../messaging';
import { notify } from '../notifications';
import type { OutboundGateOpts } from '../outbound';
import { listScheduledTenants } from '../schedules';
import { withTenant } from '../tenancy';
import { createBookingLink, revokeBookingLinks } from './booking-links';
import { estimateCovers } from '../estimate-reminders/covers';

// SPEC-2-03 confirmations and reminders, SPEC-2-06 no-show follow-up. Planning is event driven and
// idempotent (unique appointment, kind, due_at). Sending only ever goes through sendSms and
// sendEmailToContact, which both pass the outbound gate (consent, quiet hours, kill switches).

export const REMINDER_PLAN_SUBSCRIBER = 'booking-reminders-plan';
export const REMINDER_SWEEP_CRON = '*/5 * * * *';
export const STALE_MINUTES = 30;
const MIN = 60_000;

export type ReminderKind =
  | 'confirmation'
  | 'reminder'
  | 'cancelled'
  | 'rescheduled'
  | 'no_show_rebook';

const DEFAULT_TEMPLATES: Record<ReminderKind, string> = {
  confirmation:
    'Hi {first_name}, you are booked with {business} for {service} on {when}. Manage or cancel: {link}',
  reminder: 'Reminder from {business}: {service} on {when}. Manage or cancel: {link}',
  cancelled: 'Your {service} with {business} on {when} was cancelled.',
  rescheduled: 'Your {service} with {business} moved to {when}. Manage or cancel: {link}',
  no_show_rebook:
    'Hi {first_name}, we missed you on {when}. Pick a new time with {business}: {link}'
};
const VARIABLES = ['first_name', 'business', 'service', 'when', 'link'] as const;

/** Only whitelisted variables are filled; anything else in braces is removed. */
export function renderTemplate(template: string, vars: Record<(typeof VARIABLES)[number], string>) {
  return template.replace(/\{([a-z_]+)\}/g, (_m, k: string) =>
    (VARIABLES as readonly string[]).includes(k) ? vars[k as (typeof VARIABLES)[number]] : ''
  );
}

/** Absolute due times for reminder offsets before a start, dropping any already past. */
export function planReminderTimes(
  startsAt: Date,
  offsetsMinutes: readonly number[],
  now: Date
): Date[] {
  return [...new Set(offsetsMinutes)]
    .map((m) => new Date(startsAt.getTime() - m * MIN))
    .filter((d) => d.getTime() > now.getTime())
    .toSorted((a, b) => a.getTime() - b.getTime());
}

async function reminderSettings(tx: Tx) {
  const [row] = await tx.select().from(bookingReminderSettings).limit(1);
  return (
    row ?? {
      confirmationEnabled: true,
      offsetsMinutes: [1440, 120],
      channelPreference: 'sms_then_email',
      templates: {} as Record<string, string>
    }
  );
}

async function insertRows(
  tx: Tx,
  appointmentId: string,
  rows: { kind: ReminderKind; dueAt: Date }[]
) {
  if (!rows.length) return;
  await tx
    .insert(appointmentReminders)
    .values(
      rows.map((r) => ({
        tenantId: sql`app_tenant_id()` as unknown as string,
        appointmentId,
        kind: r.kind,
        dueAt: r.dueAt.toISOString()
      }))
    )
    .onConflictDoNothing();
}

const cancelPending = (tx: Tx, appointmentId: string, kinds: ReminderKind[]) =>
  tx
    .update(appointmentReminders)
    .set({ status: 'cancelled', updatedAt: sql`now()` })
    .where(
      and(
        eq(appointmentReminders.appointmentId, appointmentId),
        eq(appointmentReminders.status, 'pending'),
        inArray(appointmentReminders.kind, kinds)
      )
    );

/** Plans reminder rows from one appointment event. Safe to run twice for the same event. */
export async function planForEvent(
  tx: Tx,
  event: { name: string; appointmentId: string; rescheduled?: boolean },
  now = new Date()
) {
  const [a] = await tx
    .select()
    .from(appointments)
    .where(eq(appointments.id, event.appointmentId))
    .limit(1);
  if (!a) return;
  const settings = await reminderSettings(tx);
  // SPEC-ER-01-A3: a visit the estimate-reminder system covers gets its reminders from there, so the
  // customer is never texted twice. The booking confirmation is unaffected.
  const covered = await estimateCovers(tx, a.serviceId);
  const startsAt = new Date(a.startsAt);
  const stamp = new Date(a.statusChangedAt ?? a.updatedAt);

  if (a.status === 'cancelled') {
    await cancelPending(tx, a.id, ['confirmation', 'reminder', 'rescheduled', 'no_show_rebook']);
    await revokeBookingLinks(tx, a.id);
    await insertRows(tx, a.id, [{ kind: 'cancelled', dueAt: stamp }]);
    return;
  }
  if (a.status === 'no_show') {
    const [f] = await tx.select().from(bookingFollowupSettings).limit(1);
    await cancelPending(tx, a.id, ['reminder']);
    if (f?.rebookEnabled)
      await insertRows(tx, a.id, [
        {
          kind: 'no_show_rebook',
          dueAt: new Date(stamp.getTime() + f.rebookDelayMinutes * MIN)
        }
      ]);
    return;
  }
  // Back to scheduled or completed: an undone no-show sends nothing (SPEC-2-06-A3).
  await cancelPending(tx, a.id, ['no_show_rebook']);
  if (a.status !== 'scheduled') return;

  const reminders = covered
    ? []
    : planReminderTimes(startsAt, settings.offsetsMinutes, now).map((dueAt) => ({
        kind: 'reminder' as const,
        dueAt
      }));
  if (event.name === 'appointment.booked') {
    await insertRows(tx, a.id, [
      ...(settings.confirmationEnabled
        ? [{ kind: 'confirmation' as const, dueAt: new Date(a.createdAt) }]
        : []),
      ...reminders
    ]);
  } else if (event.rescheduled) {
    // replace the schedule: old pending reminders go, new ones are planned, the customer is told once
    await cancelPending(tx, a.id, ['confirmation', 'reminder', 'rescheduled']);
    await revokeBookingLinks(tx, a.id, 'manage');
    await insertRows(tx, a.id, [
      { kind: 'rescheduled', dueAt: new Date(a.updatedAt) },
      ...reminders
    ]);
  }
}

export function registerBookingReminderSubscribers(): void {
  for (const name of [
    'appointment.booked',
    'appointment.updated',
    'appointment.cancelled'
  ] as const) {
    subscribe(name, REMINDER_PLAN_SUBSCRIBER, async (env: EventEnvelope) => {
      const appointmentId = env.payload.appointmentId;
      if (typeof appointmentId !== 'string') return;
      await withTenant({ tenantId: env.tenantId, role: 'system' }, (tx) =>
        planForEvent(tx, {
          name,
          appointmentId,
          rescheduled: env.payload.rescheduled === true
        })
      );
    });
  }
}

export type ReminderDeps = {
  smsProvider?: SmsProvider;
  emailProvider?: EmailProvider | null;
  gate?: OutboundGateOpts;
  /** Overrides BOOKING_REMINDERS_ENABLED (tests). */
  enabled?: boolean;
  db?: Db;
  baseUrl?: string;
};

export const fmtWhen = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(d);

export type Outcome = {
  status: 'sent' | 'skipped' | 'failed' | 'retry';
  reason?: string;
  channel?: 'sms' | 'email';
  retryAt?: Date;
  messageId?: string;
};

export async function deliver(
  tenantId: string,
  contactId: string,
  channelPref: string,
  smsBody: string,
  subject: string,
  key: string,
  now: Date,
  deps: ReminderDeps,
  kind: ReminderKind
): Promise<Outcome> {
  const ctx = { tenantId, role: 'system' as const };
  const purpose = kind === 'no_show_rebook' ? 'appointment_rebook' : 'appointment_reminder';
  let failedSms = false;
  if (channelPref !== 'email_only') {
    const r = await sendSms(
      ctx,
      {
        contactId,
        module: 'crm',
        body: smsBody,
        idempotencyKey: `${key}:sms`,
        purpose,
        actor: { type: 'system' }
      },
      { provider: deps.smsProvider ?? getSmsProvider(), now, gate: deps.gate }
    );
    if (r.status === 'sent') return { status: 'sent', channel: 'sms', messageId: r.messageId };
    if (r.status === 'blocked' && r.retryAt && channelPref === 'sms_only')
      return { status: 'retry', retryAt: r.retryAt };
    failedSms = r.status === 'failed';
    if (channelPref === 'sms_only')
      return r.status === 'failed'
        ? { status: 'failed', reason: r.errorCode }
        : {
            status: 'skipped',
            reason: `blocked:${r.status === 'blocked' ? r.reason : ''}`
          };
  }
  const e = await sendEmailToContact(
    ctx,
    {
      contactId,
      module: 'crm',
      subject,
      body: smsBody,
      idempotencyKey: `${key}:email`,
      purpose,
      actor: { type: 'system' }
    },
    {
      provider:
        deps.emailProvider === undefined
          ? (resolveEmailProvider() ?? undefined)
          : (deps.emailProvider ?? undefined),
      now,
      gate: deps.gate
    }
  );
  if (e.status === 'sent') return { status: 'sent', channel: 'email', messageId: e.messageId };
  if (e.status === 'failed') return { status: 'failed', reason: e.errorCode, channel: 'email' };
  if (e.retryAt) return { status: 'retry', retryAt: e.retryAt };
  return {
    status: 'skipped',
    reason: `blocked:${e.reason}${failedSms ? ':sms_failed' : ''}`
  };
}

async function processOne(tenantId: string, reminderId: string, now: Date, deps: ReminderDeps) {
  const ctx = { tenantId, role: 'system' as const };
  const enabled = deps.enabled ?? getEnv().BOOKING_REMINDERS_ENABLED;
  const finish = (set: Partial<typeof appointmentReminders.$inferInsert>) =>
    withTenant(
      ctx,
      (tx) =>
        tx
          .update(appointmentReminders)
          .set({ ...set, updatedAt: sql`now()` })
          .where(
            and(eq(appointmentReminders.id, reminderId), eq(appointmentReminders.status, 'pending'))
          ),
      { db: deps.db }
    );

  const prep = await withTenant(
    ctx,
    async (tx) => {
      const [r] = await tx
        .select()
        .from(appointmentReminders)
        .where(eq(appointmentReminders.id, reminderId))
        .limit(1);
      if (!r || r.status !== 'pending') return null;
      const [a] = await tx
        .select()
        .from(appointments)
        .where(eq(appointments.id, r.appointmentId))
        .limit(1);
      const [t] = await tx
        .select({ name: tenants.name, tz: tenants.timezone })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1);
      const settings = await reminderSettings(tx);
      const [f] = await tx.select().from(bookingFollowupSettings).limit(1);
      const [c] = a?.contactId
        ? await tx
            .select({
              first: contacts.firstName,
              doNotCallAt: contacts.doNotCallAt,
              phone: contacts.primaryPhoneE164
            })
            .from(contacts)
            .where(eq(contacts.id, a.contactId))
            .limit(1)
        : [];
      const [svc] = a?.serviceId
        ? await tx
            .select({ name: services.name })
            .from(services)
            .where(eq(services.id, a.serviceId))
            .limit(1)
        : [];
      // SPEC-2-11-A4: Kynetic's own workspace never texts or emails a prospect on the do-not-call list.
      const [agencyRow] = await tx
        .select({ id: agencyWorkspaces.tenantId })
        .from(agencyWorkspaces)
        .where(eq(agencyWorkspaces.tenantId, tenantId))
        .limit(1);
      const onDnc =
        !!agencyRow &&
        !!c &&
        (c.doNotCallAt !== null ||
          (c.phone
            ? (
                await tx
                  .select({ id: dncEntries.id })
                  .from(dncEntries)
                  .where(and(eq(dncEntries.e164, c.phone), isNull(dncEntries.removedAt)))
                  .limit(1)
              ).length > 0
            : false));
      return { r, a, t, settings, f, c, svc, onDnc };
    },
    { db: deps.db }
  );
  if (!prep || !prep.a || !prep.t) return;
  const { r, a, t, settings } = prep;
  const kind = r.kind as ReminderKind;
  const due = new Date(r.dueAt);

  if (!enabled) return void (await finish({ status: 'skipped', skipReason: 'disabled' }));
  if (!a.contactId) return void (await finish({ status: 'skipped', skipReason: 'no_contact' }));
  if (prep.onDnc) return void (await finish({ status: 'skipped', skipReason: 'dnc' }));
  if (kind === 'reminder' && now.getTime() - due.getTime() > STALE_MINUTES * MIN)
    return void (await finish({ status: 'skipped', skipReason: 'stale' }));
  if (['confirmation', 'reminder', 'rescheduled'].includes(kind) && a.status !== 'scheduled')
    return void (await finish({
      status: 'skipped',
      skipReason: 'not_scheduled'
    }));
  if (kind === 'no_show_rebook' && a.status !== 'no_show')
    return void (await finish({
      status: 'skipped',
      skipReason: 'not_scheduled'
    }));
  if (kind === 'reminder' && new Date(a.startsAt) <= now)
    return void (await finish({ status: 'skipped', skipReason: 'past' }));

  // Link: manage links last until the visit; rebook links 14 days.
  const link =
    kind === 'cancelled'
      ? ''
      : await withTenant(
          ctx,
          async (tx) => {
            const purpose = kind === 'no_show_rebook' ? 'rebook' : 'manage';
            const expiresAt =
              purpose === 'rebook'
                ? new Date(now.getTime() + 14 * 86_400_000)
                : new Date(a.startsAt);
            const token = await createBookingLink(tx, {
              appointmentId: a.id,
              purpose,
              expiresAt
            });
            return `${deps.baseUrl ?? getEnv().APP_BASE_URL}/b/${token}`;
          },
          { db: deps.db }
        );
  const templates = (settings.templates ?? {}) as Record<string, string>;
  const custom = kind === 'no_show_rebook' ? prep.f?.rebookTemplate : templates[kind];
  const body = renderTemplate(custom || DEFAULT_TEMPLATES[kind], {
    first_name: prep.c?.first || 'there',
    business: t.name,
    service: prep.svc?.name ?? 'appointment',
    when: fmtWhen(new Date(a.startsAt), t.tz),
    link
  }).trim();
  const out = await deliver(
    tenantId,
    a.contactId,
    settings.channelPreference,
    body,
    `${t.name}: your appointment`,
    `reminder:${r.id}`,
    now,
    deps,
    kind
  );

  if (out.status === 'retry') {
    // quiet hours: try again when the window opens, unless the visit starts first
    if (out.retryAt! < new Date(a.startsAt) || kind === 'cancelled' || kind === 'no_show_rebook')
      return void (await finish({
        dueAt: out.retryAt!.toISOString(),
        attempts: r.attempts + 1
      }));
    return void (await finish({
      status: 'skipped',
      skipReason: 'quiet_hours_missed'
    }));
  }
  if (out.status === 'sent')
    return void (await finish({
      status: 'sent',
      channel: out.channel,
      messageId: out.messageId,
      sentAt: now.toISOString(),
      attempts: r.attempts + 1
    }));
  if (out.status === 'failed') {
    await finish({
      status: 'failed',
      skipReason: out.reason,
      attempts: r.attempts + 1
    });
    await withTenant(
      ctx,
      (tx) =>
        notify(tx, {
          type: 'action_needed',
          userId: null,
          title: 'A booking message could not be sent',
          body: 'A confirmation or reminder failed on every channel. Contact the customer yourself.',
          link: `/dashboard/appointments?appointment=${a.id}`
        }),
      { db: deps.db }
    );
    return;
  }
  await finish({ status: 'skipped', skipReason: out.reason });
}

/** Sends the due reminders of one tenant. Re-running is safe: finished rows are never picked again. */
export async function processDueReminders(
  tenantId: string,
  now = new Date(),
  deps: ReminderDeps = {}
) {
  const ids = await withTenant(
    { tenantId, role: 'system' },
    (tx) =>
      tx
        .select({ id: appointmentReminders.id })
        .from(appointmentReminders)
        .where(
          and(
            eq(appointmentReminders.status, 'pending'),
            lte(appointmentReminders.dueAt, now.toISOString())
          )
        )
        .orderBy(appointmentReminders.dueAt)
        .limit(100),
    { db: deps.db }
  );
  for (const { id } of ids) await processOne(tenantId, id, now, deps);
  return ids.length;
}

/** SPEC-2-06: optional auto-close. Marks past visits completed, never no_show. */
export async function autoCloseAppointments(tenantId: string, now = new Date(), db?: Db) {
  return withTenant(
    { tenantId, role: 'system' },
    async (tx) => {
      const [f] = await tx.select().from(bookingFollowupSettings).limit(1);
      if (!f?.autoCloseEnabled) return 0;
      const cutoff = new Date(now.getTime() - f.autoCloseGraceMinutes * MIN).toISOString();
      const rows = await tx
        .update(appointments)
        .set({ status: 'completed', updatedAt: sql`now()` })
        .where(
          and(
            eq(appointments.status, 'scheduled'),
            ne(appointments.status, 'cancelled'),
            lte(appointments.endsAt, cutoff)
          )
        )
        .returning({ id: appointments.id });
      // Same event a staff status change emits, so review requests and reports see auto-closed visits too.
      for (const r of rows)
        await emitEvent(tx, {
          name: 'appointment.updated',
          tenantId,
          actor: { type: 'system' },
          payload: {
            appointmentId: r.id,
            status: 'completed',
            rescheduled: false
          }
        });
      return rows.length;
    },
    { db }
  );
}

export async function registerBookingReminderWorker(): Promise<void> {
  await registerWorker('booking.reminders', async () => {
    const now = new Date();
    for (const t of await listScheduledTenants()) {
      await processDueReminders(t.tenantId, now);
      await autoCloseAppointments(t.tenantId, now);
    }
  });
}

export async function scheduleBookingReminders(): Promise<void> {
  await scheduleRecurring(
    'worker',
    'booking.reminders',
    REMINDER_SWEEP_CRON,
    {},
    'booking-reminders'
  );
}
