import { z } from 'zod';
import type { StaffCaller } from '../admin/users';
import { getLatestAuditInputs } from '../agency/audit-inputs';
import type { Db } from '../db/client';
import { AppError } from '../errors';
import { getPricingSettings, listPricingCatalog } from '../agency/pricing';
import { priceFromAudit } from '../agency/value-pricing-service';
import { parseInput } from '../validation';
import { composeCatalogQuote, type CatalogQuote } from './catalog-quote';
import { recordProposalOverrides } from './lines-service';

// SPEC-PR-05. Reads the latest saved audit numbers and the catalog, prices the chosen systems and returns
// the composed quote. Nothing is stored or sent here; overrides reach the audit log only through
// recordCatalogOverrides.
type Options = { db?: Db };

const cents = z.number().int().min(0).max(100_000_000);
const key = z.string().regex(/^[a-z][a-z0-9_]{1,59}$/);
const quoteInput = z
  .strictObject({
    dealId: z.uuid().optional(),
    prospectId: z.uuid().optional(),
    systemKeys: z.array(key).min(1).max(30),
    overrides: z
      .array(
        z.strictObject({
          key,
          setupCents: cents.optional(),
          monthlyCents: cents.optional(),
          reason: z.string()
        })
      )
      .max(30)
      .default([]),
    term: z.enum(['minimum', '6', '12']).default('minimum'),
    consentOnFile: z.boolean().default(false)
  })
  .refine((v) => Boolean(v.dealId) !== Boolean(v.prospectId), {
    message: 'exactly_one_of_deal_or_prospect',
    path: ['dealId']
  });

export type CatalogQuoteResult = CatalogQuote & {
  auditVersion: number;
  locations: number;
  valueFlag: boolean;
};

export async function buildCatalogQuote(
  caller: StaffCaller,
  raw: unknown,
  opts: Options = {}
): Promise<CatalogQuoteResult> {
  if (caller.kyneticRole !== 'admin') throw new AppError('FORBIDDEN');
  const { systemKeys, overrides, term, consentOnFile, ...target } = parseInput(quoteInput, raw);
  const [priced, inputs, settings, catalog] = await Promise.all([
    priceFromAudit(caller, { ...target, systemKeys, term }, opts),
    getLatestAuditInputs(caller, target, opts),
    getPricingSettings(caller, opts),
    listPricingCatalog(caller, opts)
  ]);
  if (!inputs) throw new AppError('NOT_FOUND');
  const picked = systemKeys.map((k) => {
    const item = catalog.find((c) => c.key === k);
    if (!item) throw new AppError('NOT_FOUND');
    return {
      key: item.key,
      name: item.name,
      needsConsent: item.needsConsent,
      status: item.status
    };
  });
  let quote: CatalogQuote;
  try {
    quote = composeCatalogQuote({
      picked,
      formula: priced.lines.map((l) => ({
        key: l.key,
        setupCents: l.setupCents,
        monthlyCents: l.monthlyCents
      })),
      overrides,
      founderPercent: inputs.founder ? settings.founderPercent : null,
      term,
      termDiscount6Percent: settings.termDiscount6Percent,
      termDiscount12Percent: settings.termDiscount12Percent,
      consentOnFile
    });
  } catch (e) {
    throw new AppError('VALIDATION_FAILED', {
      message: e instanceof Error ? e.message : undefined
    });
  }
  return {
    ...quote,
    auditVersion: priced.auditVersion,
    locations: inputs.locations,
    valueFlag: priced.flag !== null
  };
}

/** Writes one proposal.price.override audit row per override (S1-13). Admin only. */
export async function recordCatalogOverrides(
  caller: StaffCaller,
  raw: unknown,
  opts: Options = {}
): Promise<{ audited: number }> {
  const quote = await buildCatalogQuote(caller, raw, opts);
  const dealId = (raw as { dealId?: string }).dealId;
  if (!dealId) throw new AppError('VALIDATION_FAILED');
  const changed = quote.lines.filter((l) => l.source === 'override');
  if (changed.length === 0) return { audited: 0 };
  const reasons = new Map(quote.overridden.map((o) => [o.key, o.reason]));
  return recordProposalOverrides(
    caller,
    {
      dealId,
      overrides: changed.map((l) => ({
        key: l.key,
        setupCents: l.setupCents !== l.formulaSetupCents ? l.setupCents : undefined,
        monthlyCents: l.monthlyCents !== l.formulaMonthlyCents ? l.monthlyCents : undefined,
        formulaSetupCents: l.formulaSetupCents,
        formulaMonthlyCents: l.formulaMonthlyCents,
        reason: reasons.get(l.key) ?? ''
      }))
    },
    opts
  );
}
