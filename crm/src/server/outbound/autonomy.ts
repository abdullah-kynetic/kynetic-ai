import { and, count, eq, gte, inArray } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { calls, contacts, messages, tenantAutonomySettings, tenantQuietHours } from '../db/schema';
import type { QuietWindow } from '../consent/quiet-hours';
import type { GateDecision, OutboundInitiator, OutboundRequest } from './types';

/** SPEC-1-AUTO defaults. A tenant with no settings row gets exactly this: AI contact is off. */
export const AUTONOMY_DEFAULTS = {
  aiTextEnabled: false,
  aiCallEnabled: false,
  eligibleOrigins: ['inbound_inquiry', 'consented_contact'],
  maxAiTextsPerLeadDay: 2,
  maxAiTextsPerLeadWeek: 4,
  maxAiCallsPerLeadDay: 1,
  maxAiCallsPerLeadWeek: 3,
  maxAiContactsPerDay: 25
} as const;

const DAY_MS = 86_400_000;
const deny = (reason: Extract<GateDecision, { allowed: false }>['reason']): GateDecision => ({
  allowed: false,
  reason
});

/** The tenant's own narrower contact window, or undefined (SPEC-1-09). */
export async function loadTenantWindow(tx: Tx, tenantId: string): Promise<QuietWindow | undefined> {
  const [row] = await tx
    .select({
      s: tenantQuietHours.quietStartMinute,
      e: tenantQuietHours.quietEndMinute
    })
    .from(tenantQuietHours)
    .where(eq(tenantQuietHours.tenantId, tenantId))
    .limit(1);
  return row ? { startMinute: row.s, endMinute: row.e } : undefined;
}

/**
 * SPEC-1-AUTO: limits that apply only when the AI starts a send. Returns a deny, or null to carry on
 * to the consent check (which always runs last and is never skipped for the AI). Fails closed: a
 * missing setting means AI contact is off, a missing lead origin means the lead is not eligible.
 */
export async function autonomyDecision(
  tx: Tx,
  tenantId: string,
  req: OutboundRequest,
  initiator: OutboundInitiator,
  now: Date
): Promise<GateDecision | null> {
  if (initiator !== 'ai') return null;
  if (req.channel !== 'sms' && req.channel !== 'phone_call') return null;

  const [row] = await tx
    .select()
    .from(tenantAutonomySettings)
    .where(eq(tenantAutonomySettings.tenantId, tenantId))
    .limit(1);
  const s = row ?? {
    ...AUTONOMY_DEFAULTS,
    eligibleOrigins: [...AUTONOMY_DEFAULTS.eligibleOrigins]
  };

  const isText = req.channel === 'sms';
  if (isText && !s.aiTextEnabled) return deny('ai_text_off');
  if (!isText && !s.aiCallEnabled) return deny('ai_call_off');

  const [contact] = await tx
    .select({
      origin: contacts.leadOrigin,
      pausedAt: contacts.aiPausedAt,
      stoppedAt: contacts.aiContactStoppedAt
    })
    .from(contacts)
    .where(eq(contacts.id, req.contactId))
    .limit(1);
  // An invisible contact falls through to canContact, which denies it as having no consent.
  if (!contact) return null;
  if (contact.stoppedAt) return deny('ai_contact_stopped');
  if (contact.pausedAt) return deny('ai_paused');
  if (!contact.origin || !s.eligibleOrigins.includes(contact.origin)) {
    return deny('lead_not_eligible');
  }

  const since = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const aiTexts = (from: string, contactId?: string) =>
    tx
      .select({ n: count() })
      .from(messages)
      .where(
        and(
          eq(messages.tenantId, tenantId),
          eq(messages.direction, 'outbound'),
          inArray(messages.actorType, ['alex', 'automation']),
          gte(messages.createdAt, from),
          contactId ? eq(messages.contactId, contactId) : undefined
        )
      )
      .then(([r]) => r?.n ?? 0);
  const aiCalls = (from: string, contactId?: string) =>
    tx
      .select({ n: count() })
      .from(calls)
      .where(
        and(
          eq(calls.tenantId, tenantId),
          eq(calls.direction, 'outbound'),
          gte(calls.startedAt, from),
          contactId ? eq(calls.contactId, contactId) : undefined
        )
      )
      .then(([r]) => r?.n ?? 0);

  const [dayLimit, weekLimit, count24, count7d] = isText
    ? [s.maxAiTextsPerLeadDay, s.maxAiTextsPerLeadWeek, aiTexts, aiTexts]
    : [s.maxAiCallsPerLeadDay, s.maxAiCallsPerLeadWeek, aiCalls, aiCalls];
  if ((await count24(since(DAY_MS), req.contactId)) >= dayLimit) return deny('ai_attempt_cap');
  if ((await count7d(since(7 * DAY_MS), req.contactId)) >= weekLimit) {
    return deny('ai_attempt_cap');
  }

  const today = (await aiTexts(since(DAY_MS))) + (await aiCalls(since(DAY_MS)));
  if (today >= s.maxAiContactsPerDay) return deny('ai_daily_cap');
  return null;
}
