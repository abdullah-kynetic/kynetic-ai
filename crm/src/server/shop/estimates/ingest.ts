import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { recordActivity } from '../../activity';
import { contacts, dealContacts, deals, pipelines, pipelineStages } from '../../db/schema';
import { AppError, ValidationError } from '../../errors';
import { getEnv } from '../../env';
import { listFieldDefs } from '../../custom-fields';
import { moveDeal, updateDeal } from '../../deals';
import type { TenantContextInput } from '../../tenancy';
import { shopRun, type ShopOpts } from '../guard';
import {
  estimateKey,
  estimatePayloadSchema,
  type EstimateInput,
  type EstimateStatus
} from './schema';

/** Every deal made here carries this so the key is unique per tenant (deals_external_uq). */
export const ESTIMATE_IMPORTED_SOURCE = 'estimate_intake';

export type IngestResult = {
  dealId: string;
  contactId: string;
  created: boolean;
  /** True when an existing job was updated in place. */
  updated: boolean;
  contactReused: boolean;
};

export function estimateIntakeEnabled(): boolean {
  return getEnv().ESTIMATE_INTAKE_ENABLED;
}

const STAGE_FOR: Record<EstimateStatus, { names: string[]; won?: boolean; lost?: boolean }> = {
  quoted: { names: ['Quoted'] },
  approved: { names: [], won: true },
  declined: { names: [], lost: true }
};

function positionKey(now: Date): string {
  return `t${now.getTime().toString(36).padStart(9, '0')}`;
}

/**
 * Lands one estimate as a job. The same estimate (or claim) number never makes a second job: it
 * updates the first one. Customers are matched by phone. Sends nothing: no message, no call, and
 * stage moves carry the service-api origin so quote follow-up and other outbound consumers skip them.
 * Off unless ESTIMATE_INTAKE_ENABLED is true (`opts.enabled` overrides it in tests).
 */
export async function ingestEstimate(
  ctx: TenantContextInput,
  input: EstimateInput,
  opts: ShopOpts & { enabled?: boolean } = {}
): Promise<IngestResult> {
  if (!(opts.enabled ?? estimateIntakeEnabled()))
    throw new AppError('NOT_FOUND', {
      message: 'Estimate intake is not turned on.'
    });
  const e = estimatePayloadSchema.parse(input);
  const key = estimateKey(e);
  const now = opts.now ?? new Date();

  return shopRun(ctx, opts, async (tx) => {
    const [pipeline] = await tx
      .select({ id: pipelines.id })
      .from(pipelines)
      .where(eq(pipelines.isDefault, true))
      .limit(1);
    if (!pipeline) throw new ValidationError({ pipeline: ['not_found'] });
    const stages = await tx
      .select()
      .from(pipelineStages)
      .where(eq(pipelineStages.pipelineId, pipeline.id))
      .orderBy(asc(pipelineStages.position));
    const want = STAGE_FOR[e.status];
    const stage = want.won
      ? stages.find((s) => s.isWon)
      : want.lost
        ? stages.find((s) => s.isLost)
        : stages.find((s) => want.names.includes(s.name));
    if (!stage) throw new ValidationError({ status: ['no_matching_stage'] });

    // Customer: reuse by phone, else create.
    const [found] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(
          isNull(contacts.deletedAt),
          isNull(contacts.mergedIntoId),
          sql`${e.phone} = ANY(${contacts.phones})`
        )
      )
      .limit(1);
    let contactId = found?.id;
    if (!contactId) {
      const [created] = await tx
        .insert(contacts)
        .values({
          tenantId: sql`app_tenant_id()` as unknown as string,
          firstName: e.firstName,
          lastName: e.lastName ?? null,
          primaryPhoneE164: e.phone,
          primaryEmail: e.email ?? null,
          phones: [e.phone],
          emails: e.email ? [e.email] : [],
          source: e.source,
          status: 'new'
        })
        .returning({ id: contacts.id });
      contactId = created!.id;
    }

    // Only write custom fields this tenant actually has.
    const defs = new Set((await listFieldDefs(ctx, 'deal', { tx })).map((d) => d.key));
    const wanted: Record<string, string | number | undefined> = {
      vehicle_year: e.vehicle.year,
      vehicle_make: e.vehicle.make,
      vehicle_model: e.vehicle.model,
      payment_type: e.paymentType === 'insurance' ? 'Insurance' : 'Out-of-pocket',
      insurer: e.insurer,
      claim_number: e.claimNumber,
      estimate_amount: e.totalCents
    };
    const custom: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(wanted)) if (defs.has(k) && v !== undefined) custom[k] = v;

    const car = [e.vehicle.year, e.vehicle.make, e.vehicle.model].filter(Boolean).join(' ');
    const title = `Estimate ${e.estimateNumber ?? e.claimNumber}${car ? `: ${car}` : ''}`.slice(
      0,
      200
    );

    const [existing] = await tx
      .select()
      .from(deals)
      .where(
        and(
          eq(deals.importedSource, ESTIMATE_IMPORTED_SOURCE),
          eq(deals.externalId, key),
          isNull(deals.deletedAt)
        )
      )
      .limit(1);

    if (existing) {
      // Re-sent estimate: refresh figures and status, never add a second job.
      const merged = {
        ...(existing.custom as Record<string, unknown>),
        ...custom
      };
      await updateDeal(ctx, existing.id, { valueCents: e.totalCents, custom: merged }, { tx });
      if (existing.stageId !== stage.id)
        await moveDeal(
          ctx,
          existing.id,
          {
            stageId: stage.id,
            ...(stage.isLost ? { lostReason: 'Declined (estimate)' } : {})
          },
          { tx, origin: 'service-api' }
        );
      await recordActivity(tx, {
        contactId,
        dealId: existing.id,
        type: 'system',
        summary: `Estimate ${key} updated (${e.status})`,
        actor: { type: 'system' },
        meta: { source: e.source, estimateKey: key }
      });
      return {
        dealId: existing.id,
        contactId,
        created: false,
        updated: true,
        contactReused: !!found
      };
    }

    const [row] = await tx
      .insert(deals)
      .values({
        tenantId: sql`app_tenant_id()` as unknown as string,
        pipelineId: pipeline.id,
        stageId: stage.id,
        title,
        valueCents: e.totalCents,
        source: e.source,
        custom: custom,
        position: positionKey(now),
        importedSource: ESTIMATE_IMPORTED_SOURCE,
        externalId: key,
        ...(stage.isWon ? { wonAt: sql`now()` as unknown as string } : {}),
        ...(stage.isLost
          ? {
              lostAt: sql`now()` as unknown as string,
              lostReason: 'Declined (estimate)'
            }
          : {})
      })
      .returning({ id: deals.id });
    await tx.insert(dealContacts).values({
      tenantId: sql`app_tenant_id()` as unknown as string,
      dealId: row!.id,
      contactId,
      role: 'homeowner'
    });
    await recordActivity(tx, {
      contactId,
      dealId: row!.id,
      type: 'system',
      summary: `Estimate ${key} landed as a job (${e.status})`,
      actor: { type: 'system' },
      meta: { source: e.source, estimateKey: key }
    });
    return {
      dealId: row!.id,
      contactId,
      created: true,
      updated: false,
      contactReused: !!found
    };
  });
}
