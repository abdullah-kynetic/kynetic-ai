import { sql } from 'drizzle-orm';
import { audit } from '../audit';
import { getDb, type Db } from '../db/client';
import { AppError, ValidationError } from '../errors';
import { withTenant, type TenantContextInput } from '../tenancy';

// SPEC-1-21. Manual A2P 10DLC tracking per client: brand and campaign status, dates and a reason when
// rejected. The registration itself is done by hand in Twilio. This code makes no provider call and never
// changes phone_numbers.a2p_status, so the outbound gate keeps denying texts until that is approved.

export type A2pPartStatus = 'not_started' | 'submitted' | 'approved' | 'rejected';
export type A2pPart = 'brand' | 'campaign';
export const A2P_PART_STATUSES: readonly A2pPartStatus[] = [
  'not_started',
  'submitted',
  'approved',
  'rejected'
];

const NEXT: Record<A2pPartStatus, readonly A2pPartStatus[]> = {
  not_started: ['submitted'],
  submitted: ['approved', 'rejected'],
  rejected: ['submitted'],
  approved: []
};

export function canTransition(from: A2pPartStatus, to: A2pPartStatus): boolean {
  return NEXT[from].includes(to);
}

export type A2pTracking = {
  brand: {
    status: A2pPartStatus;
    submittedAt: string | null;
    decidedAt: string | null;
    reason: string | null;
  };
  campaign: {
    status: A2pPartStatus;
    submittedAt: string | null;
    decidedAt: string | null;
    reason: string | null;
  };
  updatedAt: string | null;
};

const EMPTY_PART = {
  status: 'not_started' as const,
  submittedAt: null,
  decidedAt: null,
  reason: null
};

type Row = {
  brand_status: A2pPartStatus;
  brand_submitted_at: string | null;
  brand_decided_at: string | null;
  brand_reason: string | null;
  campaign_status: A2pPartStatus;
  campaign_submitted_at: string | null;
  campaign_decided_at: string | null;
  campaign_reason: string | null;
  updated_at: string;
};

function fromRow(r: Row | undefined): A2pTracking {
  if (!r)
    return {
      brand: { ...EMPTY_PART },
      campaign: { ...EMPTY_PART },
      updatedAt: null
    };
  return {
    brand: {
      status: r.brand_status,
      submittedAt: r.brand_submitted_at,
      decidedAt: r.brand_decided_at,
      reason: r.brand_reason
    },
    campaign: {
      status: r.campaign_status,
      submittedAt: r.campaign_submitted_at,
      decidedAt: r.campaign_decided_at,
      reason: r.campaign_reason
    },
    updatedAt: r.updated_at
  };
}

const COLS = sql`brand_status, brand_submitted_at::text, brand_decided_at::text, brand_reason,
  campaign_status, campaign_submitted_at::text, campaign_decided_at::text, campaign_reason, updated_at::text`;

/** The tracking row for the tenant in `ctx`; a client with no row yet reads as not started. */
export async function getA2pTracking(ctx: TenantContextInput, db?: Db): Promise<A2pTracking> {
  return withTenant(
    ctx,
    async (tx) => {
      const rows = Array.from(
        await tx.execute<Row>(
          sql`SELECT ${COLS} FROM a2p_brand_tracking WHERE tenant_id = ${ctx.tenantId}`
        )
      );
      return fromRow(rows[0]);
    },
    { db: db ?? getDb() }
  );
}

/**
 * Moves the brand or the campaign to a new status. Admin only. A rejection needs a reason; a campaign
 * cannot be submitted before its brand is approved. Dates are set by the move, not typed in.
 */
export async function setA2pTrackingStatus(
  ctx: TenantContextInput,
  input: { part: A2pPart; status: A2pPartStatus; reason?: string },
  opts: { db?: Db; now?: () => Date } = {}
): Promise<A2pTracking> {
  if (ctx.role !== 'admin') throw new AppError('FORBIDDEN');
  const now = (opts.now ?? (() => new Date()))().toISOString();
  const reason = input.reason?.trim() ?? '';
  const errors: Record<string, string[]> = {};
  if (input.part !== 'brand' && input.part !== 'campaign') errors.part = ['unknown'];
  if (!A2P_PART_STATUSES.includes(input.status)) errors.status = ['unknown'];
  if (input.status === 'rejected') {
    if (reason.length < 5) errors.reason = ['required'];
    else if (reason.length > 500) errors.reason = ['too_long'];
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);

  const p = input.part;
  const col = (suffix: string) => sql.raw(`${p}_${suffix}`);
  return withTenant(
    ctx,
    async (tx) => {
      await tx.execute(
        sql`INSERT INTO a2p_brand_tracking (tenant_id) VALUES (${ctx.tenantId}) ON CONFLICT (tenant_id) DO NOTHING`
      );
      const cur = Array.from(
        await tx.execute<Row>(
          sql`SELECT ${COLS} FROM a2p_brand_tracking WHERE tenant_id = ${ctx.tenantId} FOR UPDATE`
        )
      )[0]!;
      const from = (p === 'brand' ? cur.brand_status : cur.campaign_status) as A2pPartStatus;
      if (!canTransition(from, input.status))
        throw new ValidationError({
          status: [`cannot_go_from_${from}_to_${input.status}`]
        });
      if (p === 'campaign' && input.status === 'submitted' && cur.brand_status !== 'approved')
        throw new ValidationError({ status: ['brand_not_approved'] });

      const submitted = input.status === 'submitted';
      const decided = input.status === 'approved' || input.status === 'rejected';
      await tx.execute(
        sql`UPDATE a2p_brand_tracking SET
              ${col('status')} = ${input.status},
              ${col('submitted_at')} = ${submitted ? now : sql`${col('submitted_at')}`},
              ${col('decided_at')} = ${decided ? now : null},
              ${col('reason')} = ${input.status === 'rejected' ? reason : null},
              updated_by = coalesce(nullif(current_setting('app.impersonator_id', true), '')::uuid, app_user_id()),
              updated_at = ${now}::timestamptz
            WHERE tenant_id = ${ctx.tenantId}`
      );
      await audit(tx, {
        action: 'a2p_tracking.changed',
        entity: 'tenant',
        entityId: ctx.tenantId,
        after: { part: p, from, status: input.status, reason: reason || null }
      });
      const rows = Array.from(
        await tx.execute<Row>(
          sql`SELECT ${COLS} FROM a2p_brand_tracking WHERE tenant_id = ${ctx.tenantId}`
        )
      );
      return fromRow(rows[0]);
    },
    { db: opts.db ?? getDb() }
  );
}

/** One plain line for the client page and the setup list. Never says texting is on before approval. */
export function a2pTrackingSummary(t: A2pTracking): string {
  if (t.brand.status === 'rejected')
    return `Brand rejected${t.brand.reason ? `: ${t.brand.reason}` : ''}. Texting stays off.`;
  if (t.campaign.status === 'rejected')
    return `Campaign rejected${t.campaign.reason ? `: ${t.campaign.reason}` : ''}. Texting stays off.`;
  if (t.brand.status === 'approved' && t.campaign.status === 'approved')
    return 'Brand and campaign approved. Texting can be turned on once the number is approved.';
  if (t.brand.status === 'approved')
    return t.campaign.status === 'submitted'
      ? 'Brand approved. Campaign is with the carriers. Texting stays off.'
      : 'Brand approved. Campaign not submitted yet. Texting stays off.';
  if (t.brand.status === 'submitted') return 'Brand is with the carriers. Texting stays off.';
  return 'Texting registration has not been started. Texting stays off.';
}
