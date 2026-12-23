import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import { agencyAuditInputs, agencyProspects, deals } from '../db/schema';
import { audit } from '../audit';
import { AppError } from '../errors';
import { parseInput } from '../validation';
import type { StaffCaller } from '../admin/users';
import { inAgency } from './index';
import { auditInputsSchema, toStored } from './audit-inputs-schema';
import { z } from 'zod';

// SPEC-PR-11. Audit-call numbers saved as numbered versions on a prospect or a deal. Nothing here
// sends anything or computes a price (S1-12 reads the latest version).

export type AuditInputsRow = typeof agencyAuditInputs.$inferSelect;
export type AuditSubject = { dealId?: string; prospectId?: string };

const subjectSchema = z
  .strictObject({
    dealId: z.uuid().optional(),
    prospectId: z.uuid().optional()
  })
  .refine((v) => Boolean(v.dealId) !== Boolean(v.prospectId), {
    message: 'exactly_one_of_deal_or_prospect',
    path: ['dealId']
  });

type Resolved = {
  dealId: string | null;
  prospectId: string | null;
  prospectIds: string[];
};

/** Finds the deal or prospect, follows a moved prospect to its deal, and lists every prospect in the lineage. */
async function resolveSubject(tx: Tx, s: AuditSubject): Promise<Resolved> {
  if (s.prospectId) {
    const [p] = await tx
      .select({ id: agencyProspects.id, moved: agencyProspects.movedDealId })
      .from(agencyProspects)
      .where(eq(agencyProspects.id, s.prospectId))
      .limit(1);
    if (!p) throw new AppError('NOT_FOUND');
    if (!p.moved) return { dealId: null, prospectId: p.id, prospectIds: [p.id] };
    return resolveDeal(tx, p.moved);
  }
  return resolveDeal(tx, s.dealId!);
}

async function resolveDeal(tx: Tx, dealId: string): Promise<Resolved> {
  const [d] = await tx
    .select({ id: deals.id })
    .from(deals)
    .where(and(eq(deals.id, dealId), isNull(deals.deletedAt)))
    .limit(1);
  if (!d) throw new AppError('NOT_FOUND');
  const from = await tx
    .select({ id: agencyProspects.id })
    .from(agencyProspects)
    .where(eq(agencyProspects.movedDealId, dealId));
  return { dealId, prospectId: null, prospectIds: from.map((p) => p.id) };
}

function lineage(r: Resolved) {
  return r.dealId
    ? or(
        eq(agencyAuditInputs.dealId, r.dealId),
        r.prospectIds.length ? inArray(agencyAuditInputs.prospectId, r.prospectIds) : undefined
      )
    : eq(agencyAuditInputs.prospectId, r.prospectId!);
}

export async function saveAuditInputs(
  caller: StaffCaller,
  raw: unknown,
  opts: { db?: Db } = {}
): Promise<AuditInputsRow> {
  const input = parseInput(auditInputsSchema, raw);
  return inAgency(
    caller,
    async (tx, tenantId) => {
      const target = await resolveSubject(tx, input);
      // One save at a time per deal or prospect, so two staff saves cannot take the same version.
      const key = target.dealId ?? target.prospectId!;
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`audit_inputs:${key}`}, 0))`
      );
      const [last] = await tx
        .select({
          v: sql<number>`coalesce(max(${agencyAuditInputs.version}), 0)::int`
        })
        .from(agencyAuditInputs)
        .where(lineage(target));
      const version = (last?.v ?? 0) + 1;
      const [row] = await tx
        .insert(agencyAuditInputs)
        .values({
          tenantId,
          dealId: target.dealId,
          prospectId: target.prospectId,
          version,
          createdBy: caller.id,
          ...toStored(input)
        })
        .returning();
      await audit(tx, {
        action: 'audit_inputs.save',
        entity: 'agency_audit_inputs',
        entityId: row!.id,
        after: {
          version,
          subject: target.dealId ? 'deal' : 'prospect',
          subject_id: key
        }
      });
      return row!;
    },
    opts
  );
}

/** Every saved version for the deal or prospect (a deal includes its prospect's), newest first. */
export async function listAuditInputVersions(
  caller: StaffCaller,
  raw: unknown,
  opts: { db?: Db } = {}
): Promise<AuditInputsRow[]> {
  const subject = parseInput(subjectSchema, raw);
  return inAgency(
    caller,
    async (tx) => {
      const target = await resolveSubject(tx, subject);
      return tx
        .select()
        .from(agencyAuditInputs)
        .where(lineage(target))
        .orderBy(desc(agencyAuditInputs.version));
    },
    opts
  );
}

export async function getLatestAuditInputs(
  caller: StaffCaller,
  raw: unknown,
  opts: { db?: Db } = {}
): Promise<AuditInputsRow | null> {
  return (await listAuditInputVersions(caller, raw, opts))[0] ?? null;
}
