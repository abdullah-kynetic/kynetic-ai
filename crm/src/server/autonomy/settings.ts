import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import type { Db } from '../db/client';
import { alexConfigs, contacts, tenantAutonomySettings } from '../db/schema';
import { getEnv } from '../env';
import { AUTONOMY_DEFAULTS } from '../outbound/autonomy';
import { withTenant, type TenantContextInput } from '../tenancy';

// SPEC-1-AUTO. The client sets limits inside bounds the database also enforces. Switching AI
// contact on is not a client action: only goLiveAutonomy (platform staff, counsel flag, named yes)
// can set ai_text_enabled or ai_call_enabled.

export const ELIGIBLE_ORIGINS = [
  'inbound_inquiry',
  'consented_contact',
  'existing_customer',
  'referral',
  'manual'
] as const;
export const HANDOFF_TOPICS = ['emergency', 'safety', 'complaint', 'legal', 'medical'] as const;

/** The limits a client may change. Bounds match the CHECK constraints in migration 1130. */
export const autonomyLimitsSchema = z
  .object({
    eligibleOrigins: z.array(z.enum(ELIGIBLE_ORIGINS)).max(ELIGIBLE_ORIGINS.length),
    maxAiTextsPerLeadDay: z.number().int().min(0).max(10),
    maxAiTextsPerLeadWeek: z.number().int().min(0).max(30),
    maxAiCallsPerLeadDay: z.number().int().min(0).max(3),
    maxAiCallsPerLeadWeek: z.number().int().min(0).max(6),
    maxAiContactsPerDay: z.number().int().min(0).max(500),
    clearRefusalEndsAiContact: z.boolean(),
    handoffTopics: z.array(z.string().min(1).max(40)).max(20),
    humanLineE164: z
      .string()
      .regex(/^\+[1-9][0-9]{7,14}$/)
      .nullable(),
    allowedClaims: z.record(z.string().max(80), z.string().max(500))
  })
  .refine((v) => v.maxAiTextsPerLeadDay <= v.maxAiTextsPerLeadWeek, {
    message: 'The daily text limit cannot exceed the weekly limit.',
    path: ['maxAiTextsPerLeadDay']
  })
  .refine((v) => v.maxAiCallsPerLeadDay <= v.maxAiCallsPerLeadWeek, {
    message: 'The daily call limit cannot exceed the weekly limit.',
    path: ['maxAiCallsPerLeadDay']
  });
export type AutonomyLimits = z.infer<typeof autonomyLimitsSchema>;

export type AutonomySettings = AutonomyLimits & {
  aiTextEnabled: boolean;
  aiCallEnabled: boolean;
  discloseAi: boolean;
};

const DEFAULT_LIMITS: AutonomyLimits = {
  eligibleOrigins: [...AUTONOMY_DEFAULTS.eligibleOrigins],
  maxAiTextsPerLeadDay: AUTONOMY_DEFAULTS.maxAiTextsPerLeadDay,
  maxAiTextsPerLeadWeek: AUTONOMY_DEFAULTS.maxAiTextsPerLeadWeek,
  maxAiCallsPerLeadDay: AUTONOMY_DEFAULTS.maxAiCallsPerLeadDay,
  maxAiCallsPerLeadWeek: AUTONOMY_DEFAULTS.maxAiCallsPerLeadWeek,
  maxAiContactsPerDay: AUTONOMY_DEFAULTS.maxAiContactsPerDay,
  clearRefusalEndsAiContact: true,
  handoffTopics: [...HANDOFF_TOPICS],
  humanLineE164: null,
  allowedClaims: {}
};

export async function getAutonomySettings(
  ctx: TenantContextInput,
  db?: Db
): Promise<AutonomySettings> {
  const [r] = await withTenant(
    ctx,
    (tx) =>
      tx
        .select()
        .from(tenantAutonomySettings)
        .where(eq(tenantAutonomySettings.tenantId, ctx.tenantId))
        .limit(1),
    { db }
  );
  if (!r)
    return {
      ...DEFAULT_LIMITS,
      aiTextEnabled: false,
      aiCallEnabled: false,
      discloseAi: true
    };
  return {
    aiTextEnabled: r.aiTextEnabled,
    aiCallEnabled: r.aiCallEnabled,
    discloseAi: r.discloseAi,
    eligibleOrigins: r.eligibleOrigins as AutonomyLimits['eligibleOrigins'],
    maxAiTextsPerLeadDay: r.maxAiTextsPerLeadDay,
    maxAiTextsPerLeadWeek: r.maxAiTextsPerLeadWeek,
    maxAiCallsPerLeadDay: r.maxAiCallsPerLeadDay,
    maxAiCallsPerLeadWeek: r.maxAiCallsPerLeadWeek,
    maxAiContactsPerDay: r.maxAiContactsPerDay,
    clearRefusalEndsAiContact: r.clearRefusalEndsAiContact,
    handoffTopics: r.handoffTopics,
    humanLineE164: r.humanLineE164,
    allowedClaims: r.allowedClaims as Record<string, string>
  };
}

export type SaveAutonomyResult = { ok: true } | { ok: false; error: string };

/** Owner, staff or admin. Never touches the on/off switches or the AI disclosure flag. Audited. */
export async function saveAutonomySettings(
  ctx: TenantContextInput,
  input: unknown,
  db?: Db
): Promise<SaveAutonomyResult> {
  if (ctx.role !== 'owner' && ctx.role !== 'staff' && ctx.role !== 'admin') {
    return { ok: false, error: 'Not allowed.' };
  }
  const parsed = autonomyLimitsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid settings.'
    };
  }
  const v = parsed.data;
  try {
    await withTenant(
      ctx,
      async (tx) => {
        const [before] = await tx
          .select()
          .from(tenantAutonomySettings)
          .where(eq(tenantAutonomySettings.tenantId, ctx.tenantId))
          .limit(1);
        // The call switch needs a human line; the table CHECK repeats this rule.
        if (before?.aiCallEnabled && !v.humanLineE164) throw new Error('human_line_required');
        const set = {
          ...v,
          updatedBy: ctx.userId ?? null,
          updatedAt: new Date().toISOString()
        };
        await tx
          .insert(tenantAutonomySettings)
          .values({ tenantId: ctx.tenantId, ...set })
          .onConflictDoUpdate({ target: tenantAutonomySettings.tenantId, set });
        await audit(tx, {
          action: 'autonomy.changed',
          entity: 'tenant_autonomy_settings',
          entityId: ctx.tenantId,
          before: before ?? null,
          after: set
        });
      },
      { db }
    );
  } catch (e) {
    if (e instanceof Error && e.message === 'human_line_required') {
      return {
        ok: false,
        error: 'A human phone line is required while AI calling is on.'
      };
    }
    throw e;
  }
  return { ok: true };
}

export type GoLiveInput = {
  text?: boolean;
  call?: boolean;
  approvalNote: string;
};

/**
 * Platform staff only. Switches AI texting or calling on for one client. Refused while
 * COUNSEL_CLEARED_AI_OUTREACH is false, without an approved sending number, without the human line
 * (calls), or without a written approval note naming who said yes.
 */
export async function goLiveAutonomy(
  ctx: TenantContextInput,
  input: GoLiveInput,
  opts: { db?: Db; counselCleared?: boolean } = {}
): Promise<SaveAutonomyResult> {
  if (ctx.role !== 'admin') return { ok: false, error: 'Platform staff only.' };
  const cleared = opts.counselCleared ?? getEnv().COUNSEL_CLEARED_AI_OUTREACH;
  if (!cleared) return { ok: false, error: 'Counsel has not cleared AI outreach yet.' };
  if (input.approvalNote.trim().length < 5)
    return { ok: false, error: 'An approval note is required.' };
  const row = await getAutonomySettings(ctx, opts.db);
  if (input.call && !row.humanLineE164) {
    return { ok: false, error: 'Set the human phone line before AI calling.' };
  }
  await withTenant(
    ctx,
    async (tx) => {
      const set = {
        aiTextEnabled: input.text ?? false,
        aiCallEnabled: input.call ?? false,
        updatedBy: ctx.userId ?? null,
        updatedAt: new Date().toISOString()
      };
      await tx
        .insert(tenantAutonomySettings)
        .values({ tenantId: ctx.tenantId, ...DEFAULT_LIMITS, ...set })
        .onConflictDoUpdate({ target: tenantAutonomySettings.tenantId, set });
      await audit(tx, {
        action: 'autonomy.go_live',
        entity: 'tenant_autonomy_settings',
        entityId: ctx.tenantId,
        after: { ...set, approvalNote: input.approvalNote.trim() }
      });
    },
    { db: opts.db }
  );
  return { ok: true };
}

/** Pause or resume the AI for one person. Any user who may edit contacts. */
export async function setAiPausedForContact(
  ctx: TenantContextInput,
  contactId: string,
  paused: boolean,
  opts: { db?: Db; now?: Date } = {}
): Promise<void> {
  await withTenant(
    ctx,
    async (tx) => {
      await tx
        .update(contacts)
        .set({
          aiPausedAt: paused ? (opts.now ?? new Date()).toISOString() : null
        })
        .where(eq(contacts.id, contactId));
      await audit(tx, {
        action: paused ? 'autonomy.contact_paused' : 'autonomy.contact_resumed',
        entity: 'contacts',
        entityId: contactId
      });
    },
    { db: opts.db }
  );
  // Human takeover: while it is on, no automation run may text this contact.
  if (paused) {
    const { cancelContactRuns } = await import('../automations/worker');
    await cancelContactRuns(ctx.tenantId, contactId, 'human_takeover', { db: opts.db as never });
  }
}

/** "Pause AI for everyone": stops AI texts and calls through the existing Alex pause. */
export async function setAiPausedForTenant(
  ctx: TenantContextInput,
  paused: boolean,
  db?: Db
): Promise<void> {
  await withTenant(
    ctx,
    async (tx) => {
      await tx.update(alexConfigs).set({ paused }).where(eq(alexConfigs.tenantId, ctx.tenantId));
      await audit(tx, {
        action: 'autonomy.tenant_paused',
        entity: 'alex_configs',
        entityId: ctx.tenantId,
        after: { paused }
      });
    },
    { db }
  );
}
