import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import { cleanDisclosure, disclosureVersion } from '../compliance/disclosure';
import type { Db } from '../db/client';
import { tenantRecordingPolicy, tenantRecordingPolicyHistory } from '../db/schema';
import { getEnv } from '../env';
import { withTenant, type TenantContextInput } from '../tenancy';

// SPEC-1-10. The recording policy and its dated history. Nothing here turns recording on for a real
// call: that needs the tenant switch, RECORDING_ENABLED, and counsel sign-off (KI-002).

export const recordingPolicySchema = z.object({
  recordingEnabled: z.boolean(),
  disclosureText: z.string().trim().min(1).max(600),
  playDisclosureEveryCall: z.boolean().default(true),
  twoPartyMode: z
    .enum(['disclose_all', 'disclose_two_party_only', 'no_recording_two_party'])
    .default('disclose_all'),
  recordingRetentionDays: z.number().int().min(1).max(365).default(30)
});
export type RecordingPolicyInput = z.input<typeof recordingPolicySchema>;

export type RecordingPolicy = z.output<typeof recordingPolicySchema> & {
  disclosureVersion: string;
};

export async function getRecordingPolicy(
  ctx: TenantContextInput,
  db?: Db
): Promise<RecordingPolicy | null> {
  const [r] = await withTenant(
    ctx,
    (tx) =>
      tx
        .select()
        .from(tenantRecordingPolicy)
        .where(eq(tenantRecordingPolicy.tenantId, ctx.tenantId))
        .limit(1),
    { db }
  );
  return r
    ? {
        recordingEnabled: r.recordingEnabled,
        disclosureText: r.disclosureText,
        disclosureVersion: r.disclosureVersion,
        playDisclosureEveryCall: r.playDisclosureEveryCall,
        twoPartyMode: r.twoPartyMode as RecordingPolicy['twoPartyMode'],
        recordingRetentionDays: r.recordingRetentionDays
      }
    : null;
}

/**
 * A call may be recorded only when the client switched it on AND the platform flag allows it AND a
 * policy with a disclosure exists. Anything else means no recording is stored (SPEC-1-10-A1).
 */
export function recordingAllowed(
  policy: Pick<RecordingPolicy, 'recordingEnabled'> | null,
  platformEnabled = getEnv().RECORDING_ENABLED
): boolean {
  return !!policy?.recordingEnabled && platformEnabled;
}

export type SavePolicyResult =
  | { ok: true; version: string; changed: boolean }
  | { ok: false; error: string };

/** Owner and staff only. Writes the policy, a history row and an audit row in one transaction. */
export async function saveRecordingPolicy(
  ctx: TenantContextInput,
  input: RecordingPolicyInput,
  db?: Db
): Promise<SavePolicyResult> {
  if (ctx.role !== 'owner' && ctx.role !== 'staff' && ctx.role !== 'admin') {
    return { ok: false, error: 'Not allowed.' };
  }
  const parsed = recordingPolicySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid.' };
  const v = parsed.data;
  const text = cleanDisclosure(v.disclosureText);
  if (!text) return { ok: false, error: 'The disclosure text is required.' };
  const version = disclosureVersion(text);

  return withTenant(
    ctx,
    async (tx) => {
      const [before] = await tx
        .select()
        .from(tenantRecordingPolicy)
        .where(eq(tenantRecordingPolicy.tenantId, ctx.tenantId))
        .limit(1);
      const row = {
        recordingEnabled: v.recordingEnabled,
        disclosureText: text,
        disclosureVersion: version,
        playDisclosureEveryCall: v.playDisclosureEveryCall,
        twoPartyMode: v.twoPartyMode,
        recordingRetentionDays: v.recordingRetentionDays,
        updatedBy: ctx.userId ?? null,
        updatedAt: new Date().toISOString()
      };
      const changed =
        !before ||
        before.disclosureVersion !== version ||
        before.recordingEnabled !== v.recordingEnabled ||
        before.twoPartyMode !== v.twoPartyMode ||
        before.recordingRetentionDays !== v.recordingRetentionDays;
      await tx
        .insert(tenantRecordingPolicy)
        .values({ tenantId: ctx.tenantId, ...row })
        .onConflictDoUpdate({
          target: tenantRecordingPolicy.tenantId,
          set: row
        });
      if (changed) {
        await tx.insert(tenantRecordingPolicyHistory).values({
          tenantId: ctx.tenantId,
          disclosureVersion: version,
          disclosureText: text,
          recordingEnabled: v.recordingEnabled,
          twoPartyMode: v.twoPartyMode,
          recordingRetentionDays: v.recordingRetentionDays,
          changedBy: ctx.userId ?? null
        });
        await audit(tx, {
          action: 'calls.recording_policy_changed',
          entity: 'tenant_recording_policy',
          entityId: ctx.tenantId,
          before: before
            ? {
                version: before.disclosureVersion,
                enabled: before.recordingEnabled
              }
            : null,
          after: { version, enabled: v.recordingEnabled }
        });
      }
      return { ok: true as const, version, changed };
    },
    { db }
  );
}

export type RecordingPolicyVersion = {
  version: string;
  text: string;
  recordingEnabled: boolean;
  twoPartyMode: RecordingPolicy['twoPartyMode'];
  retentionDays: number;
  changedAt: string;
};

/** SPEC-1-10 settings screen: the dated versions, newest first (A4). Tenant-scoped by RLS. */
export async function listRecordingPolicyHistory(
  ctx: TenantContextInput,
  db?: Db,
  limit = 50
): Promise<RecordingPolicyVersion[]> {
  const rows = await withTenant(
    ctx,
    (tx) =>
      tx
        .select()
        .from(tenantRecordingPolicyHistory)
        .orderBy(desc(tenantRecordingPolicyHistory.changedAt))
        .limit(limit),
    { db }
  );
  return rows.map((r) => ({
    version: r.disclosureVersion,
    text: r.disclosureText,
    recordingEnabled: r.recordingEnabled,
    twoPartyMode: r.twoPartyMode as RecordingPolicy['twoPartyMode'],
    retentionDays: r.recordingRetentionDays,
    changedAt: new Date(r.changedAt).toISOString()
  }));
}
