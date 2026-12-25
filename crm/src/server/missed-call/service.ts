import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  calls,
  contacts,
  missedCallTextbacks,
  tenantMissedCallSettings,
  tenants
} from '../db/schema';
import { enqueue } from '../jobs';
import { sendSms } from '../messaging/sms';
import type { SmsProvider } from '../adapters/sms/types';
import { audit } from '../audit';
import type { OutboundGateOpts } from '../outbound';
import { withTenant, type TenantContextInput } from '../tenancy';
import { DEFAULT_MISSED_CALL_BODY, fillMissedCallBody, validateMissedCallBody } from './template';
import {
  MISSED_CALL_DELAY_SECONDS,
  buildOwnerSummary,
  clampMissedCallDelaySeconds,
  planSendTime,
  takeoverStopsAutomation,
  textEligibility,
  type CallerChoice
} from '../automations/message-rules';

// SPEC-1-08. One text per caller per window, after a delay, through the gate at send time.
// Consent basis for an unconsented caller is a counsel question (DN-09): until it is answered the
// gate's own no_consent deny applies and the row records why nothing was sent.

export const MISSED_CALL_QUEUE = 'messaging.missed_call';

export type MissedCallSettings = {
  enabled: boolean;
  body: string;
  delaySeconds: number;
  windowMinutes: number;
};

export const MISSED_CALL_DEFAULTS: MissedCallSettings = {
  enabled: false,
  body: DEFAULT_MISSED_CALL_BODY,
  delaySeconds: MISSED_CALL_DELAY_SECONDS.default,
  windowMinutes: 240
};

export type MissedCallDeps = {
  db?: Db;
  provider?: SmsProvider;
  now?: Date;
  /** Gate options for the send, e.g. outboundEnabled in tests. */
  gate?: OutboundGateOpts;
  /** Enqueue the delayed job. Tests replace it. */
  schedule?: (tenantId: string, rowId: string, at: Date) => Promise<unknown>;
};

const defaultSchedule = (tenantId: string, rowId: string, at: Date) =>
  enqueue(MISSED_CALL_QUEUE, { tenantId, rowId }, { startAfter: at });

export async function getMissedCallSettings(
  ctx: TenantContextInput,
  db?: Db
): Promise<MissedCallSettings> {
  const [row] = await withTenant(
    ctx,
    (tx) =>
      tx
        .select()
        .from(tenantMissedCallSettings)
        .where(eq(tenantMissedCallSettings.tenantId, ctx.tenantId))
        .limit(1),
    { db }
  );
  if (!row) return MISSED_CALL_DEFAULTS;
  return {
    enabled: row.enabled,
    body: row.body ?? DEFAULT_MISSED_CALL_BODY,
    delaySeconds: clampMissedCallDelaySeconds(row.delaySeconds),
    windowMinutes: row.windowMinutes
  };
}

export type SaveResult = { ok: true } | { ok: false; error: string };

/** Owner and staff only. Validates the text and bounds; audited with before and after. */
export async function saveMissedCallSettings(
  ctx: TenantContextInput,
  input: {
    enabled: boolean;
    body?: string | null;
    delaySeconds?: number;
    windowMinutes?: number;
  },
  db?: Db
): Promise<SaveResult> {
  if (ctx.role !== 'owner' && ctx.role !== 'staff' && ctx.role !== 'admin') {
    return { ok: false, error: 'Not allowed.' };
  }
  let body: string | null = null;
  if (input.body != null && input.body.trim() !== '') {
    const v = validateMissedCallBody(input.body);
    if (!v.ok) return v;
    body = v.body;
  }
  const delay = input.delaySeconds ?? MISSED_CALL_DELAY_SECONDS.default;
  const window = input.windowMinutes ?? 240;
  if (
    !Number.isInteger(delay) ||
    delay < MISSED_CALL_DELAY_SECONDS.min ||
    delay > MISSED_CALL_DELAY_SECONDS.max
  ) {
    return {
      ok: false,
      error: `The delay must be between ${MISSED_CALL_DELAY_SECONDS.min} and ${MISSED_CALL_DELAY_SECONDS.max} seconds.`
    };
  }
  if (!Number.isInteger(window) || window < 15 || window > 1440) {
    return {
      ok: false,
      error: 'The window must be between 15 and 1440 minutes.'
    };
  }
  await withTenant(
    ctx,
    async (tx) => {
      const [before] = await tx
        .select()
        .from(tenantMissedCallSettings)
        .where(eq(tenantMissedCallSettings.tenantId, ctx.tenantId))
        .limit(1);
      const values = {
        enabled: input.enabled,
        body,
        delaySeconds: delay,
        windowMinutes: window,
        updatedBy: ctx.userId ?? null,
        updatedAt: new Date().toISOString()
      };
      await tx
        .insert(tenantMissedCallSettings)
        .values({ tenantId: ctx.tenantId, ...values })
        .onConflictDoUpdate({
          target: tenantMissedCallSettings.tenantId,
          set: values
        });
      await audit(tx, {
        action: 'missed_call.settings',
        entity: 'tenant_missed_call_settings',
        entityId: ctx.tenantId,
        before: before ?? null,
        after: values
      });
    },
    { db }
  );
  return { ok: true };
}

const windowStart = (at: Date, minutes: number) => {
  const ms = minutes * 60_000;
  return new Date(Math.floor(at.getTime() / ms) * ms);
};

export type DecideResult =
  | { status: 'scheduled'; rowId: string; scheduledFor: Date }
  | { status: 'skipped'; reason: string };

/** The subscriber's body. Idempotent on (tenant, call) and on (tenant, caller, window). */
export async function decideMissedCall(
  ctx: TenantContextInput,
  callId: string,
  deps: MissedCallDeps = {}
): Promise<DecideResult> {
  const settings = await getMissedCallSettings(ctx, deps.db);
  if (!settings.enabled) return { status: 'skipped', reason: 'disabled' };

  const out = await withTenant(
    ctx,
    async (tx) => {
      const [call] = await tx
        .select({
          contactId: calls.contactId,
          startedAt: calls.startedAt,
          direction: calls.direction,
          outcome: calls.outcome
        })
        .from(calls)
        .where(eq(calls.id, callId))
        .limit(1);
      if (!call || call.direction !== 'inbound')
        return { status: 'skipped', reason: 'not_inbound' } as const;
      if (call.outcome !== 'no_answer' && call.outcome !== 'voicemail') {
        return { status: 'skipped', reason: 'answered' } as const;
      }
      const [seen] = await tx
        .select({ id: missedCallTextbacks.id })
        .from(missedCallTextbacks)
        .where(eq(missedCallTextbacks.callId, callId))
        .limit(1);
      if (seen) return { status: 'skipped', reason: 'duplicate_call' } as const;

      const startedAt = new Date(call.startedAt);
      const wStart = windowStart(startedAt, settings.windowMinutes);
      const due = new Date(startedAt.getTime() + settings.delaySeconds * 1000);
      let caller = `unknown:${callId}`;
      let contact: {
        phone: string | null;
        lineType: string | null;
        doNotCallAt: string | null;
        aiPausedAt: string | null;
        timezone: string | null;
      } | null = null;
      if (call.contactId) {
        const [c] = await tx
          .select({
            phone: contacts.primaryPhoneE164,
            lineType: contacts.phoneLineType,
            doNotCallAt: contacts.doNotCallAt,
            aiPausedAt: contacts.aiPausedAt,
            timezone: contacts.timezone
          })
          .from(contacts)
          .where(eq(contacts.id, call.contactId))
          .limit(1);
        contact = c ?? null;
        if (c?.phone) caller = c.phone;
      }
      // Quiet hours: a text due outside the contact window is held until it opens, and why is recorded.
      const planned = planSendTime(due, contact?.timezone);
      const scheduledFor = planned.at;
      const base = {
        tenantId: ctx.tenantId,
        callId,
        callerE164: caller,
        contactId: call.contactId,
        windowStart: wStart.toISOString(),
        scheduledFor: scheduledFor.toISOString(),
        holdReason: planned.holdReason
      };
      // An unknown caller is never created as a contact; staff see a notice from the row.
      if (!call.contactId) {
        await tx
          .insert(missedCallTextbacks)
          .values({ ...base, status: 'skipped', skipReason: 'no_contact' })
          .onConflictDoNothing();
        return { status: 'skipped', reason: 'no_contact' } as const;
      }
      // A person has taken over: automation does not text this caller.
      if (contact && takeoverStopsAutomation(contact)) {
        await tx
          .insert(missedCallTextbacks)
          .values({ ...base, status: 'skipped', skipReason: 'human_takeover' })
          .onConflictDoNothing();
        return { status: 'skipped', reason: 'human_takeover' } as const;
      }
      // Landlines, unwanted callers and unknown line types get no text. Unknown is flagged for a person.
      const eligibility = textEligibility({
        lineType: contact?.lineType,
        doNotCallAt: contact?.doNotCallAt
      });
      if (!eligibility.eligible) {
        await tx
          .insert(missedCallTextbacks)
          .values({
            ...base,
            status: 'skipped',
            skipReason: eligibility.reason,
            flaggedForPerson: eligibility.flagForPerson
          })
          .onConflictDoNothing();
        return { status: 'skipped', reason: eligibility.reason } as const;
      }
      const [row] = await tx
        .insert(missedCallTextbacks)
        .values({ ...base, status: 'scheduled' })
        .onConflictDoNothing()
        .returning({ id: missedCallTextbacks.id });
      if (!row) {
        // Same caller, same window: record the second call as skipped on its own row key.
        await tx
          .insert(missedCallTextbacks)
          .values({
            ...base,
            callerE164: `${caller}#${callId}`,
            status: 'skipped',
            skipReason: 'already_texted'
          })
          .onConflictDoNothing();
        return { status: 'skipped', reason: 'already_texted' } as const;
      }
      return { status: 'scheduled', rowId: row.id, scheduledFor } as const;
    },
    { db: deps.db }
  );
  if (out.status === 'scheduled') {
    await (deps.schedule ?? defaultSchedule)(ctx.tenantId, out.rowId, out.scheduledFor);
  }
  return out;
}

const CANCEL_REASONS = new Set(['opted_out', 'consent_revoked', 'internal_dnc']);
const SKIP_REASONS = new Set(['no_consent', 'unknown_timezone', 'sms_not_approved', 'module_off']);

export type ProcessResult = { status: string; reason?: string };

/** The delayed job. Re-reads settings and runs the gate again, so a STOP during the delay cancels the text. */
export async function processMissedCall(
  ctx: TenantContextInput,
  rowId: string,
  deps: MissedCallDeps & { provider: SmsProvider }
): Promise<ProcessResult> {
  const now = deps.now ?? new Date();
  const settings = await getMissedCallSettings(ctx, deps.db);
  const [row] = await withTenant(
    ctx,
    (tx) => tx.select().from(missedCallTextbacks).where(eq(missedCallTextbacks.id, rowId)).limit(1),
    { db: deps.db }
  );
  if (!row || row.status !== 'scheduled')
    return { status: 'noop', reason: row?.status ?? 'missing' };

  const finish = async (status: string, reason: string | null, messageId?: string) => {
    await withTenant(
      ctx,
      (tx) =>
        tx
          .update(missedCallTextbacks)
          .set({ status, skipReason: reason, messageId: messageId ?? null })
          .where(
            and(eq(missedCallTextbacks.id, rowId), eq(missedCallTextbacks.status, 'scheduled'))
          ),
      { db: deps.db }
    );
    return { status, reason: reason ?? undefined };
  };

  if (!settings.enabled) return finish('cancelled', 'disabled');
  if (!row.contactId) return finish('skipped', 'no_contact');
  const [live] = await withTenant(
    ctx,
    (tx) =>
      tx
        .select({ aiPausedAt: contacts.aiPausedAt })
        .from(contacts)
        .where(eq(contacts.id, row.contactId!))
        .limit(1),
    { db: deps.db }
  );
  if (live && takeoverStopsAutomation(live)) return finish('cancelled', 'human_takeover');

  const [tenant] = await withTenant(
    ctx,
    (tx) =>
      tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, ctx.tenantId)).limit(1),
    { db: deps.db }
  );
  const body = fillMissedCallBody(settings.body, {
    business: tenant?.name ?? 'us'
  });
  const result = await sendSms(
    ctx,
    {
      contactId: row.contactId,
      module: 'missed_call_textback',
      purpose: 'missed_call_textback',
      body,
      idempotencyKey: `missed-call-textback:${row.callId}`,
      actor: { type: 'automation' }
    },
    { provider: deps.provider, now, gate: deps.gate }
  );
  if (result.status === 'sent') return finish('sent', null, result.messageId);
  if (result.status === 'failed') return finish('failed', result.errorCode);
  if (result.reason === 'quiet_hours' && result.retryAt) {
    // Held until the contact window opens, whatever the window setting, and the reason is recorded.
    await withTenant(
      ctx,
      (tx) =>
        tx
          .update(missedCallTextbacks)
          .set({
            scheduledFor: result.retryAt!.toISOString(),
            holdReason: 'quiet_hours'
          })
          .where(eq(missedCallTextbacks.id, rowId)),
      { db: deps.db }
    );
    await (deps.schedule ?? defaultSchedule)(ctx.tenantId, rowId, result.retryAt);
    return { status: 'rescheduled', reason: 'quiet_hours' };
  }
  if (CANCEL_REASONS.has(result.reason)) return finish('cancelled', result.reason);
  if (SKIP_REASONS.has(result.reason)) return finish('skipped', result.reason);
  return finish('blocked', result.reason);
}

/**
 * Records what the caller chose (keep going by text, leave a message, or talk to the team). Record only:
 * no voice or AI behavior changes. The row is found by call id.
 */
export async function recordCallerChoice(
  ctx: TenantContextInput,
  callId: string,
  choice: CallerChoice,
  db?: Db
): Promise<boolean> {
  return withTenant(
    ctx,
    async (tx) => {
      const rows = await tx
        .update(missedCallTextbacks)
        .set({
          callerChoice: choice,
          flaggedForPerson: choice === 'team' ? true : undefined
        })
        .where(eq(missedCallTextbacks.callId, callId))
        .returning({ id: missedCallTextbacks.id });
      return rows.length > 0;
    },
    { db }
  );
}

/**
 * Prepares the short owner summary for a missed-call conversation and stores it on the row, to be
 * shown in the portal. No email and no text goes out. No phone number is written into it.
 */
export async function prepareOwnerSummary(
  ctx: TenantContextInput,
  callId: string,
  opts: { callerReplied: boolean; db?: Db; now?: Date }
): Promise<string | null> {
  return withTenant(
    ctx,
    async (tx) => {
      const [row] = await tx
        .select()
        .from(missedCallTextbacks)
        .where(eq(missedCallTextbacks.callId, callId))
        .limit(1);
      if (!row) return null;
      const [tenant] = await tx
        .select({ name: tenants.name })
        .from(tenants)
        .where(eq(tenants.id, ctx.tenantId))
        .limit(1);
      let firstName: string | null = null;
      if (row.contactId) {
        const [c] = await tx
          .select({ firstName: contacts.firstName })
          .from(contacts)
          .where(eq(contacts.id, row.contactId))
          .limit(1);
        firstName = c?.firstName || null;
      }
      const summary = buildOwnerSummary({
        businessName: tenant?.name ?? 'your business',
        firstName,
        choice: (row.callerChoice as CallerChoice | null) ?? null,
        textsSent: row.status === 'sent' ? 1 : 0,
        callerReplied: opts.callerReplied,
        needsPerson: row.flaggedForPerson
      });
      await tx
        .update(missedCallTextbacks)
        .set({
          ownerSummary: summary,
          ownerSummaryAt: (opts.now ?? new Date()).toISOString()
        })
        .where(eq(missedCallTextbacks.id, row.id));
      return summary;
    },
    { db: opts.db }
  );
}
