import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import { can, type Actor } from '../auth/permissions';
import type { Db, Tx } from '../db/client';
import { approvals, messages } from '../db/schema';
import { AppError, ValidationError } from '../errors';
import { emitEvent } from '../events';
import { withTenant, type TenantContextInput } from '../tenancy';

// SPEC-4-08. A human checkpoint: an approval authorizes content, never delivery. A send that follows
// an approval still passes the outbound gate.

/** Kinds that can never be skipped. A recipe manifest may not mark one of these as `none`. */
export const MANDATORY_KINDS = ['money', 'legal', 'licensed', 'first_message'] as const;
export type ApprovalKind = (typeof MANDATORY_KINDS)[number] | 'other';
export const APPROVAL_KINDS = [...MANDATORY_KINDS, 'other'] as const;

/** Who may decide a given kind. Money, legal and licensed work need the owner. */
export const REQUIRED_ROLE: Record<ApprovalKind, 'owner' | 'staff'> = {
  money: 'owner',
  legal: 'owner',
  licensed: 'owner',
  first_message: 'staff',
  other: 'staff'
};

export const requestApprovalSchema = z.strictObject({
  kind: z.enum(APPROVAL_KINDS),
  subjectType: z.string().min(1).max(64),
  subjectId: z.string().min(1).max(120),
  summary: z.string().min(1).max(500),
  payload: z.record(z.string(), z.unknown()).optional(),
  runId: z.uuid().optional(),
  agentRunId: z.uuid().optional(),
  llmAuditId: z.uuid().optional()
});
export type RequestApprovalInput = z.output<typeof requestApprovalSchema>;

export const decisionSchema = z.strictObject({
  decision: z.enum(['approved', 'rejected']),
  note: z.string().max(1000).optional(),
  editedPayload: z.record(z.string(), z.unknown()).optional()
});

/** Creates a pending approval, or returns the existing one for the same run and subject (retries). */
export async function requestApproval(tx: Tx, tenantId: string, input: RequestApprovalInput) {
  const [row] = await tx
    .insert(approvals)
    .values({
      tenantId,
      kind: input.kind,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      summary: input.summary,
      payload: input.payload ?? null,
      runId: input.runId ?? null,
      agentRunId: input.agentRunId ?? null,
      llmAuditId: input.llmAuditId ?? null,
      requiredRole: REQUIRED_ROLE[input.kind]
    })
    .onConflictDoNothing()
    .returning();
  if (row) {
    await emitEvent(tx, {
      name: 'approval.requested',
      tenantId,
      actor: { type: 'system' },
      payload: { approvalId: row.id, kind: row.kind, origin: 'service-api' }
    });
    return { approval: row, created: true };
  }
  const [existing] = await tx
    .select()
    .from(approvals)
    .where(
      and(
        eq(approvals.subjectType, input.subjectType),
        eq(approvals.subjectId, input.subjectId),
        eq(approvals.kind, input.kind),
        input.runId ? eq(approvals.runId, input.runId) : sql`${approvals.runId} is null`
      )
    )
    .limit(1);
  if (!existing) throw new AppError('NOT_FOUND');
  return { approval: existing, created: false };
}

/** The portal detects a first message to a never-messaged contact; the model never decides this. */
export async function isFirstMessage(tx: Tx, contactId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.contactId, contactId), eq(messages.direction, 'outbound')))
    .limit(1);
  return !row;
}

export async function listApprovals(
  ctx: TenantContextInput,
  opts: { status?: string; db?: Db } = {}
) {
  return withTenant(
    ctx,
    (tx) =>
      tx
        .select({
          id: approvals.id,
          kind: approvals.kind,
          summary: approvals.summary,
          status: approvals.status,
          requiredRole: approvals.requiredRole,
          createdAt: approvals.createdAt,
          expiresAt: approvals.expiresAt
        })
        .from(approvals)
        .where(opts.status ? eq(approvals.status, opts.status) : undefined)
        .orderBy(desc(approvals.createdAt))
        .limit(100),
    { db: opts.db }
  );
}

export async function getApproval(tx: Tx, id: string) {
  const [row] = await tx.select().from(approvals).where(eq(approvals.id, id)).limit(1);
  if (!row) throw new AppError('NOT_FOUND');
  return row;
}

/**
 * A signed-in person decides. Only a person can: no service scope can decide (there is no
 * `approvals:decide` scope). A second decision is a 409 that returns the stored one.
 */
export async function decideApproval(
  ctx: TenantContextInput,
  actor: Actor,
  id: string,
  input: unknown,
  opts: { db?: Db } = {}
) {
  const parsed = decisionSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError({ body: ['invalid'] });
  if (!can(actor, 'approvals.decide', ctx.tenantId)) throw new AppError('FORBIDDEN');
  return withTenant(
    ctx,
    async (tx) => {
      const [row] = await tx
        .select()
        .from(approvals)
        .where(eq(approvals.id, id))
        .for('update')
        .limit(1);
      if (!row) throw new AppError('NOT_FOUND');
      const isOwnerish = actor.membership?.role === 'owner' || actor.kyneticRole === 'admin';
      if (row.requiredRole === 'owner' && !isOwnerish) throw new AppError('FORBIDDEN');
      if (row.status !== 'pending') {
        throw new AppError('CONFLICT', {
          message: `Already ${row.status}.`
        });
      }
      if (new Date(row.expiresAt).getTime() < Date.now()) {
        throw new AppError('CONFLICT', { message: 'This approval has expired.' });
      }
      if (parsed.data.decision === 'rejected' && !parsed.data.note?.trim()) {
        throw new ValidationError({ note: ['required_on_reject'] });
      }
      const [done] = await tx
        .update(approvals)
        .set({
          status: parsed.data.decision,
          decidedBy: actor.userId,
          decidedAt: sql`now()`,
          decisionNote: parsed.data.note ?? null,
          editedPayload: parsed.data.editedPayload ?? null
        })
        .where(eq(approvals.id, id))
        .returning();
      await audit(tx, {
        action: `approval.${parsed.data.decision}`,
        entity: 'approval',
        entityId: id,
        after: { kind: row.kind, decision: parsed.data.decision }
      });
      await emitEvent(tx, {
        name: 'approval.decided',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: actor.userId },
        payload: { approvalId: id, decision: parsed.data.decision, kind: row.kind }
      });
      return done!;
    },
    { db: opts.db }
  );
}

/** Pending approvals past `expires_at` expire. Silence means no action. Worker, system role. */
export async function expireApprovals(tx: Tx, now = new Date()): Promise<number> {
  const rows = await tx
    .update(approvals)
    .set({ status: 'expired' })
    .where(and(eq(approvals.status, 'pending'), lt(approvals.expiresAt, now.toISOString())))
    .returning({ id: approvals.id, tenantId: approvals.tenantId, kind: approvals.kind });
  for (const r of rows) {
    await emitEvent(tx, {
      name: 'approval.expired',
      tenantId: r.tenantId,
      actor: { type: 'system' },
      payload: { approvalId: r.id, kind: r.kind }
    });
  }
  return rows.length;
}
