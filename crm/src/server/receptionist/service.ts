import { sql } from 'drizzle-orm';
import { audit } from '../audit';
import { getDb, type Db } from '../db/client';
import { getEnv } from '../env';
import { AppError, ValidationError } from '../errors';
import { isModuleEnabled } from '../modules';
import {
  CLOSING_LINE,
  DEFAULT_ESCALATION_KEYWORDS,
  replyTo,
  shouldAnswer,
  validateSettings,
  type ReceptionistSettingsInput,
  type ValidSettings
} from './policy';
import type { InboundCall } from './provider';
import { withTenant, type TenantContextInput } from '../tenancy';

// SPEC-S4-A2. Inbound AI receptionist over a stub provider. This file never starts a call, never sends a
// text or email, and imports no outbound, messaging or real voice code (a test reads the source to prove it).

export type CallOutcome = 'answered' | 'handed_off' | 'needs_callback';

export const DEFAULT_SETTINGS: ValidSettings = {
  enabled: false,
  answerMode: 'after_hours_only',
  greeting: 'Thanks for calling. I am the automated assistant. How can I help?',
  maySay: null,
  handoffNumberE164: null,
  escalationKeywords: [...DEFAULT_ESCALATION_KEYWORDS]
};

type SettingsRow = {
  enabled: boolean;
  answer_mode: ValidSettings['answerMode'];
  greeting: string;
  may_say: string | null;
  handoff_number_e164: string | null;
  escalation_keywords: string[];
};

function fromRow(r: SettingsRow | undefined): ValidSettings {
  if (!r)
    return { ...DEFAULT_SETTINGS, escalationKeywords: [...DEFAULT_SETTINGS.escalationKeywords] };
  return {
    enabled: r.enabled,
    answerMode: r.answer_mode,
    greeting: r.greeting,
    maySay: r.may_say,
    handoffNumberE164: r.handoff_number_e164,
    escalationKeywords: r.escalation_keywords
  };
}

export async function getReceptionistSettings(
  ctx: TenantContextInput,
  db?: Db
): Promise<ValidSettings> {
  return withTenant(
    ctx,
    async (tx) => {
      const rows = Array.from(
        await tx.execute<SettingsRow>(
          sql`SELECT enabled, answer_mode, greeting, may_say, handoff_number_e164, escalation_keywords
              FROM receptionist_settings WHERE tenant_id = ${ctx.tenantId}`
        )
      );
      return fromRow(rows[0]);
    },
    { db: db ?? getDb() }
  );
}

/** Owner or Kynetic admin only. The database refuses other roles as well. */
export async function saveReceptionistSettings(
  ctx: TenantContextInput,
  input: ReceptionistSettingsInput,
  opts: { db?: Db; now?: () => Date } = {}
): Promise<ValidSettings> {
  if (ctx.role !== 'owner' && ctx.role !== 'admin') throw new AppError('FORBIDDEN');
  const now = (opts.now ?? (() => new Date()))().toISOString();
  return withTenant(
    ctx,
    async (tx) => {
      const cur = fromRow(
        Array.from(
          await tx.execute<SettingsRow>(
            sql`SELECT enabled, answer_mode, greeting, may_say, handoff_number_e164, escalation_keywords
                FROM receptionist_settings WHERE tenant_id = ${ctx.tenantId} FOR UPDATE`
          )
        )[0]
      );
      const v = validateSettings(input, cur);
      if (!v.ok) throw new ValidationError(v.errors);
      const s = v.value;
      await tx.execute(
        sql`INSERT INTO receptionist_settings
              (tenant_id, enabled, answer_mode, greeting, may_say, handoff_number_e164, escalation_keywords,
               updated_by, updated_at)
            VALUES (${ctx.tenantId}, ${s.enabled}, ${s.answerMode}, ${s.greeting}, ${s.maySay},
                    ${s.handoffNumberE164}, ${sql.raw('ARRAY[')}${sql.join(
                      s.escalationKeywords.map((k) => sql`${k}`),
                      sql`, `
                    )}${sql.raw(']::text[]')},
                    coalesce(nullif(current_setting('app.impersonator_id', true), '')::uuid, app_user_id()),
                    ${now}::timestamptz)
            ON CONFLICT (tenant_id) DO UPDATE SET
              enabled = EXCLUDED.enabled, answer_mode = EXCLUDED.answer_mode, greeting = EXCLUDED.greeting,
              may_say = EXCLUDED.may_say, handoff_number_e164 = EXCLUDED.handoff_number_e164,
              escalation_keywords = EXCLUDED.escalation_keywords, updated_by = EXCLUDED.updated_by,
              updated_at = EXCLUDED.updated_at`
      );
      await audit(tx, {
        action: 'receptionist.settings_changed',
        entity: 'tenant',
        entityId: ctx.tenantId,
        before: cur,
        after: s
      });
      return s;
    },
    { db: opts.db ?? getDb() }
  );
}

export type InboundResult =
  | { handled: false; reason: 'flag_off' | 'module_off' | 'settings_off' | 'not_now' }
  | {
      handled: true;
      duplicate: boolean;
      callId: string;
      outcome: CallOutcome;
      lines: { seq: number; speaker: 'caller' | 'assistant' | 'system'; body: string }[];
    };

/**
 * Handles one inbound call. All three switches must be on (env flag, tenant module, tenant setting) or
 * nothing is written. The same provider call id twice records nothing new.
 */
export async function handleInboundCall(
  ctx: TenantContextInput,
  call: InboundCall,
  state: { isOpenNow: boolean; unanswered?: boolean },
  opts: { db?: Db; envEnabled?: boolean } = {}
): Promise<InboundResult> {
  if (!(opts.envEnabled ?? getEnv().AI_RECEPTIONIST_ENABLED))
    return { handled: false, reason: 'flag_off' };
  const db = opts.db ?? getDb();
  return withTenant(
    ctx,
    async (tx) => {
      if (!(await isModuleEnabled(ctx, 'ai_receptionist', { tx })))
        return { handled: false as const, reason: 'module_off' as const };
      const s = fromRow(
        Array.from(
          await tx.execute<SettingsRow>(
            sql`SELECT enabled, answer_mode, greeting, may_say, handoff_number_e164, escalation_keywords
                FROM receptionist_settings WHERE tenant_id = ${ctx.tenantId}`
          )
        )[0]
      );
      if (!s.enabled) return { handled: false as const, reason: 'settings_off' as const };
      if (
        !shouldAnswer(s.answerMode, { isOpenNow: state.isOpenNow, unanswered: !!state.unanswered })
      )
        return { handled: false as const, reason: 'not_now' as const };

      const lines: { speaker: 'caller' | 'assistant' | 'system'; body: string }[] = [
        { speaker: 'assistant', body: s.greeting }
      ];
      let outcome: CallOutcome = 'answered';
      let reason: string | null = null;
      for (const turn of call.callerTurns) {
        const text = turn.trim().slice(0, 2000);
        if (!text) continue;
        lines.push({ speaker: 'caller', body: text });
        const r = replyTo(text, s);
        lines.push({ speaker: 'assistant', body: r.text });
        if (r.end) {
          outcome = r.end.outcome;
          reason = r.end.reason;
          lines.push({
            speaker: 'system',
            body:
              r.end.outcome === 'handed_off'
                ? `Handed off to ${s.handoffNumberE164}. Reason: ${r.end.reason}.`
                : `Needs a call back. Reason: ${r.end.reason}.`
          });
          break;
        }
      }
      if (outcome === 'answered') lines.push({ speaker: 'assistant', body: CLOSING_LINE });

      const inserted = Array.from(
        await tx.execute<{ id: string }>(
          sql`INSERT INTO receptionist_calls
                (tenant_id, provider_call_id, caller_e164, contact_id, started_at, ended_at, outcome, handoff_reason)
              VALUES (${ctx.tenantId}, ${call.providerCallId}, ${call.callerE164},
                      (SELECT id FROM contacts WHERE tenant_id = ${ctx.tenantId} AND primary_phone_e164 = ${call.callerE164}
                         AND deleted_at IS NULL ORDER BY created_at LIMIT 1),
                      ${call.startedAt.toISOString()}::timestamptz, ${call.startedAt.toISOString()}::timestamptz,
                      ${outcome}, ${reason})
              ON CONFLICT (tenant_id, provider_call_id) DO NOTHING
              RETURNING id`
        )
      );
      if (!inserted[0]) {
        const ex = Array.from(
          await tx.execute<{ id: string; outcome: CallOutcome }>(
            sql`SELECT id, outcome FROM receptionist_calls
                WHERE tenant_id = ${ctx.tenantId} AND provider_call_id = ${call.providerCallId}`
          )
        )[0]!;
        const old = Array.from(
          await tx.execute<{
            seq: number;
            speaker: 'caller' | 'assistant' | 'system';
            body: string;
          }>(
            sql`SELECT seq, speaker, body FROM receptionist_transcript_lines
                WHERE tenant_id = ${ctx.tenantId} AND call_id = ${ex.id} ORDER BY seq`
          )
        );
        return {
          handled: true as const,
          duplicate: true,
          callId: ex.id,
          outcome: ex.outcome,
          lines: old
        };
      }
      const callId = inserted[0].id;
      for (const [seq, l] of lines.entries()) {
        await tx.execute(
          sql`INSERT INTO receptionist_transcript_lines (tenant_id, call_id, seq, speaker, body)
              VALUES (${ctx.tenantId}, ${callId}, ${seq}, ${l.speaker}, ${l.body})`
        );
      }
      return {
        handled: true as const,
        duplicate: false,
        callId,
        outcome,
        lines: lines.map((l, seq) => ({ seq, ...l }))
      };
    },
    { db }
  );
}

export type NeedsPersonCall = {
  id: string;
  callerE164: string | null;
  startedAt: string;
  outcome: Exclude<CallOutcome, 'answered'>;
  handoffReason: string | null;
};

/** Calls a person must look at, oldest first, until someone marks them reviewed. */
export async function listCallsNeedingPerson(
  ctx: TenantContextInput,
  db?: Db
): Promise<NeedsPersonCall[]> {
  return withTenant(
    ctx,
    async (tx) =>
      Array.from(
        await tx.execute<{
          id: string;
          caller_e164: string | null;
          started_at: string;
          outcome: NeedsPersonCall['outcome'];
          handoff_reason: string | null;
        }>(
          sql`SELECT id, caller_e164, started_at::text, outcome, handoff_reason
              FROM receptionist_calls
              WHERE tenant_id = ${ctx.tenantId} AND outcome <> 'answered' AND reviewed_at IS NULL
              ORDER BY started_at, id`
        )
      ).map((r) => ({
        id: r.id,
        callerE164: r.caller_e164,
        startedAt: r.started_at,
        outcome: r.outcome,
        handoffReason: r.handoff_reason
      })),
    { db: db ?? getDb() }
  );
}

/** The whole transcript of one call, in order. */
export async function getCallTranscript(ctx: TenantContextInput, callId: string, db?: Db) {
  return withTenant(
    ctx,
    async (tx) =>
      Array.from(
        await tx.execute<{ seq: number; speaker: 'caller' | 'assistant' | 'system'; body: string }>(
          sql`SELECT seq, speaker, body FROM receptionist_transcript_lines
              WHERE tenant_id = ${ctx.tenantId} AND call_id = ${callId} ORDER BY seq`
        )
      ),
    { db: db ?? getDb() }
  );
}

/** Staff or owner marks a handed-off or callback call as dealt with. The transcript stays. */
export async function markCallReviewed(
  ctx: TenantContextInput,
  callId: string,
  opts: { db?: Db; now?: () => Date } = {}
): Promise<void> {
  if (!ctx.userId) throw new AppError('FORBIDDEN');
  const now = (opts.now ?? (() => new Date()))().toISOString();
  await withTenant(
    ctx,
    async (tx) => {
      const res = Array.from(
        await tx.execute<{ id: string }>(
          sql`UPDATE receptionist_calls
              SET reviewed_at = ${now}::timestamptz,
                  reviewed_by = coalesce(nullif(current_setting('app.impersonator_id', true), '')::uuid, app_user_id())
              WHERE tenant_id = ${ctx.tenantId} AND id = ${callId} AND outcome <> 'answered' AND reviewed_at IS NULL
              RETURNING id`
        )
      );
      if (!res[0]) throw new AppError('NOT_FOUND');
      await audit(tx, {
        action: 'receptionist.call_reviewed',
        entity: 'receptionist_call',
        entityId: callId,
        after: {}
      });
    },
    { db: opts.db ?? getDb() }
  );
}
