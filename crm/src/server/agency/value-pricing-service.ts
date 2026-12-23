import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { StaffCaller } from '../admin/users';
import { audit } from '../audit';
import type { Db } from '../db/client';
import { AppError } from '../errors';
import { parseInput } from '../validation';
import { getLatestAuditInputs } from './audit-inputs';
import { inAgency } from './index';
import { getPricingSettings, listPricingCatalog } from './pricing';
import { computeValuePricing, type ValuePricingResult } from './value-pricing';

// SPEC-PR-12. Reads the latest saved audit numbers, the pricing settings, the catalog anchors and the
// value assumptions (all editable rows) and runs the pure formula. Nothing is sent and no price is stored
// here; S1-13 turns the result into proposal lines. A result below the floor writes an audit row so the
// owner sees the flag.
type Options = { db?: Db };

const subject = z
  .strictObject({
    dealId: z.uuid().optional(),
    prospectId: z.uuid().optional(),
    systemKeys: z
      .array(z.string().regex(/^[a-z][a-z0-9_]{1,59}$/))
      .min(1)
      .max(50),
    term: z.enum(['minimum', '6', '12']).default('minimum')
  })
  .refine((v) => Boolean(v.dealId) !== Boolean(v.prospectId), {
    message: 'exactly_one_of_deal_or_prospect',
    path: ['dealId']
  });

const assumptionPatch = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/),
  value: z.number().int().min(0).max(100_000_000)
});

/** Catalog keys spelled differently from the value model keys (SPEC-PR-05). The result keeps the catalog key. */
const MODEL_KEY_ALIAS: Record<string, string> = {
  quote_follow_up: 'quote_followup',
  // The catalog row is "Speed to lead with missed-call text-back", so it is priced on the bundle value.
  speed_to_lead: 'speed_to_lead_bundle'
};

function requireAdmin(caller: StaffCaller) {
  if (caller.kyneticRole !== 'admin') throw new AppError('FORBIDDEN');
}

type AssumptionRow = { key: string; value: number };

/** The value assumptions; the first read creates the rows from the database defaults. Admin only. */
export async function listValueAssumptions(
  caller: StaffCaller,
  opts: Options = {}
): Promise<Record<string, number>> {
  requireAdmin(caller);
  return inAgency(
    caller,
    async (tx, tenantId) => {
      await tx.execute(sql`select pricing_value_seed(${tenantId}::uuid)`);
      const rows = await tx.execute<AssumptionRow>(
        sql`select key, value from pricing_value_assumptions where tenant_id=${tenantId} order by key`
      );
      return Object.fromEntries(rows.map((r) => [r.key, Number(r.value)]));
    },
    opts
  );
}

export async function updateValueAssumption(
  caller: StaffCaller,
  raw: unknown,
  opts: Options = {}
): Promise<Record<string, number>> {
  requireAdmin(caller);
  const { key, value } = parseInput(assumptionPatch, raw);
  await listValueAssumptions(caller, opts);
  await inAgency(
    caller,
    async (tx, tenantId) => {
      const [before] = await tx.execute<AssumptionRow>(
        sql`select key, value from pricing_value_assumptions where tenant_id=${tenantId} and key=${key} for update`
      );
      if (!before) throw new AppError('NOT_FOUND');
      await tx.execute(
        sql`update pricing_value_assumptions set value=${value}, updated_by=${caller.id}, updated_at=now() where tenant_id=${tenantId} and key=${key}`
      );
      await audit(tx, {
        action: 'pricing.value_assumption.update',
        entity: 'pricing_value_assumption',
        entityId: tenantId,
        before: { key, value: Number(before.value) },
        after: { key, value }
      });
    },
    opts
  );
  return listValueAssumptions(caller, opts);
}

export type ValuePricingQuote = ValuePricingResult & {
  auditVersion: number;
  systems: { key: string; name: string; status: 'draft' | 'approved' }[];
};

/** Prices the chosen catalog systems from the subject's latest saved audit numbers. Admin only. */
export async function priceFromAudit(
  caller: StaffCaller,
  raw: unknown,
  opts: Options = {}
): Promise<ValuePricingQuote> {
  requireAdmin(caller);
  const { systemKeys, term, ...target } = parseInput(subject, raw);
  const inputs = await getLatestAuditInputs(caller, target, opts);
  if (!inputs) throw new AppError('NOT_FOUND');
  const [settings, catalog, assumptions] = await Promise.all([
    getPricingSettings(caller, opts),
    listPricingCatalog(caller, opts),
    listValueAssumptions(caller, opts)
  ]);
  const picked = systemKeys.map((k) => {
    const item = catalog.find((c) => c.key === k);
    if (!item) throw new AppError('NOT_FOUND');
    return item;
  });
  // Founder and term discounts come off before the ten-times check, so it runs on the price the client pays.
  const founder = (inputs.founder ? settings.founderPercent : null) ?? 0;
  const termOff =
    (term === '6'
      ? settings.termDiscount6Percent
      : term === '12'
        ? settings.termDiscount12Percent
        : null) ?? 0;
  const result = computeValuePricing({
    paidBps: {
      setup: (100 - founder) * 100,
      monthly: (100 - founder) * (100 - termOff)
    },
    audit: {
      newLeadsPerMonth: inputs.newLeadsPerMonth,
      leadToJobRateBps: inputs.leadToJobRateBps,
      missedCallsPerMonth: inputs.missedCallsPerMonth,
      quotesPerMonth: inputs.quotesPerMonth,
      quoteCloseRateBps: inputs.quoteCloseRateBps,
      pastContacts: inputs.pastContacts,
      avgJobRevenueCents: inputs.avgJobRevenueCents,
      locations: inputs.locations
    },
    systems: picked.map((p) => ({
      key: MODEL_KEY_ALIAS[p.key] ?? p.key,
      anchorSetupCents: p.anchorSetupCents ?? p.setupCents,
      anchorMonthlyCents: p.anchorMonthlyCents ?? p.monthlyCents
    })),
    settings,
    assumptions
  });
  const back = new Map(picked.map((p) => [MODEL_KEY_ALIAS[p.key] ?? p.key, p.key]));
  result.lines = result.lines.map((l) => ({
    ...l,
    key: back.get(l.key) ?? l.key
  }));
  if (result.flag) {
    await inAgency(
      caller,
      (tx) =>
        audit(tx, {
          action: 'pricing.value.flag',
          entity: 'agency_audit_inputs',
          entityId: inputs.id,
          after: {
            reason: result.flag!.reason,
            audit_version: inputs.version,
            systems: systemKeys,
            scale_bps: result.scaleBps
          }
        }),
      opts
    );
  }
  return {
    ...result,
    auditVersion: inputs.version,
    systems: picked.map((p) => ({
      key: p.key,
      name: p.name,
      status: p.status
    }))
  };
}
