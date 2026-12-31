import { and, eq, lte, sql } from 'drizzle-orm';
import type { EmailProvider } from '../adapters/email';
import type { SmsProvider } from '../adapters/sms/types';
import {
  agencyWorkspaces,
  appointments,
  contacts,
  estimateReminders,
  estimateReminderSettings,
  services,
  tenants
} from '../db/schema';
import type { Db, Tx } from '../db/client';
import { getEnv } from '../env';
import { subscribe, type EventEnvelope } from '../events';
import { registerWorker, scheduleRecurring } from '../jobs';
import { notify } from '../notifications';
import type { OutboundGateOpts } from '../outbound';
import { listScheduledTenants } from '../schedules';
import { withTenant } from '../tenancy';
import { createBookingLink } from '../appointments/booking-links';
import { ESTIMATE_REMINDER_OFFSETS_MINUTES } from '../automations/message-rules';
import { deliver, fmtWhen, planReminderTimes, STALE_MINUTES } from '../appointments/reminders';

// SPEC-ER-01 estimate reminders. Reuses the booking reminder planner and sender: planning is event
// driven and idempotent (unique appointment, due_at); every send goes through deliver(), which uses
// sendSms and sendEmailToContact and so passes the outbound gate (consent, quiet hours, kill switches).

// Defaults are 24 hours and 2 hours before the visit (message-rules.ts ESTIMATE_REMINDER_OFFSETS_MINUTES).
export const DEFAULT_ESTIMATE_OFFSETS_MINUTES = ESTIMATE_REMINDER_OFFSETS_MINUTES;
export const ESTIMATE_PLAN_SUBSCRIBER = 'estimate-reminders-plan';
export const ESTIMATE_SWEEP_CRON = '*/5 * * * *';
const MIN = 60_000;
export const DEFAULT_ESTIMATE_TEMPLATE =
  'Hi {first_name}, a reminder that {business} is coming for your estimate on {when}.{prep} Need to change it? {link}';
const VARIABLES = ['first_name', 'business', 'when', 'prep', 'link'] as const;

/** Only whitelisted variables are filled; anything else in braces is removed. */
export function renderEstimateTemplate(
  template: string,
  vars: Record<(typeof VARIABLES)[number], string>
) {
  return template.replace(/\{([a-z_]+)\}/g, (_m, k: string) =>
    (VARIABLES as readonly string[]).includes(k) ? vars[k as (typeof VARIABLES)[number]] : ''
  );
}

export type EstimateSettingsInput = {
  enabled?: boolean;
  serviceIds?: string[];
  offsetsMinutes?: number[];
  channelPreference?: 'sms_then_email' | 'email_only' | 'sms_only';
  prepNote?: string | null;
};

/** Staff settings write. Creates the row on first save; every field is optional. */
export async function saveEstimateSettings(tx: Tx, input: EstimateSettingsInput) {
  const set = {
    ...(input.enabled !== undefined && { enabled: input.enabled }),
    ...(input.serviceIds && { serviceIds: [...new Set(input.serviceIds)] }),
    ...(input.offsetsMinutes && {
      offsetsMinutes: [...new Set(input.offsetsMinutes)]
    }),
    ...(input.channelPreference && {
      channelPreference: input.channelPreference
    }),
    ...(input.prepNote !== undefined && {
      prepNote: input.prepNote?.trim() || null
    }),
    updatedAt: sql`now()`
  };
  await tx
    .insert(estimateReminderSettings)
    .values({ tenantId: sql`app_tenant_id()` as unknown as string, ...set })
    .onConflictDoUpdate({ target: estimateReminderSettings.tenantId, set });
}

async function insertRows(tx: Tx, appointmentId: string, dueAts: Date[]) {
  if (!dueAts.length) return;
  await tx
    .insert(estimateReminders)
    .values(
      dueAts.map((d) => ({
        tenantId: sql`app_tenant_id()` as unknown as string,
        appointmentId,
        dueAt: d.toISOString()
      }))
    )
    .onConflictDoNothing();
}

const cancelPending = (tx: Tx, appointmentId: string) =>
  tx
    .update(estimateReminders)
    .set({ status: 'cancelled', updatedAt: sql`now()` })
    .where(
      and(
        eq(estimateReminders.appointmentId, appointmentId),
        eq(estimateReminders.status, 'pending')
      )
    );

/** Plans reminder rows from one appointment event. Safe to run twice for the same event. */
export async function planEstimateReminders(
  tx: Tx,
  event: { appointmentId: string },
  now = new Date()
) {
  const [a] = await tx
    .select()
    .from(appointments)
    .where(eq(appointments.id, event.appointmentId))
    .limit(1);
  if (!a) return;
  const [s] = await tx.select().from(estimateReminderSettings).limit(1);
  // Anything that is not a live scheduled visit loses its pending reminders (cancel, no-show, completed).
  if (a.status !== 'scheduled') return void (await cancelPending(tx, a.id));
  if (!s?.enabled || !a.serviceId || !s.serviceIds.includes(a.serviceId)) {
    // settings changed or the service is not an estimate visit: drop anything already planned
    return void (await cancelPending(tx, a.id));
  }
  // Re-plan from the current start time: a moved visit gets a fresh schedule (SPEC-ER-01-A5).
  const times = planReminderTimes(new Date(a.startsAt), s.offsetsMinutes, now);
  const keep = new Set(times.map((t) => t.toISOString()));
  const pending = await tx
    .select({ id: estimateReminders.id, dueAt: estimateReminders.dueAt })
    .from(estimateReminders)
    .where(and(eq(estimateReminders.appointmentId, a.id), eq(estimateReminders.status, 'pending')));
  for (const p of pending)
    if (!keep.has(new Date(p.dueAt).toISOString()))
      await tx
        .update(estimateReminders)
        .set({ status: 'cancelled', updatedAt: sql`now()` })
        .where(eq(estimateReminders.id, p.id));
  await insertRows(tx, a.id, times);
}

export function registerEstimateReminderSubscribers(): void {
  for (const name of [
    'appointment.booked',
    'appointment.updated',
    'appointment.cancelled'
  ] as const) {
    subscribe(name, ESTIMATE_PLAN_SUBSCRIBER, async (env: EventEnvelope) => {
      const appointmentId = env.payload.appointmentId;
      if (typeof appointmentId !== 'string') return;
      await withTenant({ tenantId: env.tenantId, role: 'system' }, (tx) =>
        planEstimateReminders(tx, { appointmentId })
      );
    });
  }
}

export type EstimateReminderDeps = {
  smsProvider?: SmsProvider;
  emailProvider?: EmailProvider | null;
  gate?: OutboundGateOpts;
  /** Overrides ESTIMATE_REMINDERS_ENABLED (tests). */
  enabled?: boolean;
  db?: Db;
  baseUrl?: string;
};

async function processOne(
  tenantId: string,
  reminderId: string,
  now: Date,
  deps: EstimateReminderDeps
) {
  const ctx = { tenantId, role: 'system' as const };
  const enabled = deps.enabled ?? getEnv().ESTIMATE_REMINDERS_ENABLED;
  const finish = (set: Partial<typeof estimateReminders.$inferInsert>) =>
    withTenant(
      ctx,
      (tx) =>
        tx
          .update(estimateReminders)
          .set({ ...set, updatedAt: sql`now()` })
          .where(
            and(eq(estimateReminders.id, reminderId), eq(estimateReminders.status, 'pending'))
          ),
      { db: deps.db }
    );

  const prep = await withTenant(
    ctx,
    async (tx) => {
      const [r] = await tx
        .select()
        .from(estimateReminders)
        .where(eq(estimateReminders.id, reminderId))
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
      const [s] = await tx.select().from(estimateReminderSettings).limit(1);
      const [c] = a?.contactId
        ? await tx
            .select({
              first: contacts.firstName,
              doNotCallAt: contacts.doNotCallAt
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
      const [agencyRow] = await tx
        .select({ id: agencyWorkspaces.tenantId })
        .from(agencyWorkspaces)
        .where(eq(agencyWorkspaces.tenantId, tenantId))
        .limit(1);
      return { r, a, t, s, c, svc, isAgency: !!agencyRow };
    },
    { db: deps.db }
  );
  if (!prep || !prep.a || !prep.t) return;
  const { r, a, t, s, c } = prep;
  const due = new Date(r.dueAt);

  if (!enabled || !s?.enabled)
    return void (await finish({ status: 'skipped', skipReason: 'disabled' }));
  if (!a.contactId) return void (await finish({ status: 'skipped', skipReason: 'no_contact' }));
  // Kynetic's own workspace never texts a prospect on the do-not-call list (same rule as SPEC-2-11-A4).
  if (prep.isAgency && c?.doNotCallAt)
    return void (await finish({ status: 'skipped', skipReason: 'dnc' }));
  if (a.status !== 'scheduled')
    return void (await finish({
      status: 'skipped',
      skipReason: 'not_scheduled'
    }));
  if (now.getTime() - due.getTime() > STALE_MINUTES * MIN)
    return void (await finish({ status: 'skipped', skipReason: 'stale' }));
  if (new Date(a.startsAt) <= now)
    return void (await finish({ status: 'skipped', skipReason: 'past' }));

  const link = await withTenant(
    ctx,
    async (tx) => {
      const token = await createBookingLink(tx, {
        appointmentId: a.id,
        purpose: 'manage',
        expiresAt: new Date(a.startsAt)
      });
      return `${deps.baseUrl ?? getEnv().APP_BASE_URL}/b/${token}`;
    },
    { db: deps.db }
  );
  const body = renderEstimateTemplate(DEFAULT_ESTIMATE_TEMPLATE, {
    first_name: c?.first || 'there',
    business: t.name,
    when: fmtWhen(new Date(a.startsAt), t.tz),
    prep: s.prepNote ? ` ${s.prepNote}` : '',
    link
  })
    .replace(/\s+/g, ' ')
    .trim();
  const out = await deliver(
    tenantId,
    a.contactId,
    s.channelPreference,
    body,
    `${t.name}: your estimate visit`,
    `estimate-reminder:${r.id}`,
    now,
    deps,
    'reminder'
  );

  if (out.status === 'retry') {
    // quiet hours: try again when the window opens, unless the visit starts first
    if (out.retryAt! < new Date(a.startsAt))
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
          title: 'An estimate reminder could not be sent',
          body: 'A reminder for an estimate visit failed on every channel. Contact the customer yourself.',
          link: `/dashboard/appointments?appointment=${a.id}`
        }),
      { db: deps.db }
    );
    return;
  }
  await finish({ status: 'skipped', skipReason: out.reason });
}

/** Sends the due estimate reminders of one tenant. Re-running is safe: finished rows are never picked again. */
export async function processDueEstimateReminders(
  tenantId: string,
  now = new Date(),
  deps: EstimateReminderDeps = {}
) {
  const ids = await withTenant(
    { tenantId, role: 'system' },
    (tx) =>
      tx
        .select({ id: estimateReminders.id })
        .from(estimateReminders)
        .where(
          and(
            eq(estimateReminders.status, 'pending'),
            lte(estimateReminders.dueAt, now.toISOString())
          )
        )
        .orderBy(estimateReminders.dueAt)
        .limit(100),
    { db: deps.db }
  );
  for (const { id } of ids) await processOne(tenantId, id, now, deps);
  return ids.length;
}

export async function registerEstimateReminderWorker(): Promise<void> {
  await registerWorker('estimate.reminders', async () => {
    const now = new Date();
    for (const t of await listScheduledTenants())
      await processDueEstimateReminders(t.tenantId, now);
  });
}

export async function scheduleEstimateReminders(): Promise<void> {
  await scheduleRecurring(
    'worker',
    'estimate.reminders',
    ESTIMATE_SWEEP_CRON,
    {},
    'estimate-reminders'
  );
}
