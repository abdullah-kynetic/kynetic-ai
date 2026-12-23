import { priceTerm, type TermChoice, type TermPricing } from '../agency/contract-terms';
import { consentFlags, type ConsentFlag } from './consent-flag';
import {
  buildProposalLines,
  paymentSchedule,
  ESTIMATE_LINE,
  FIRST_HALF_LINE,
  type PriceOverride,
  type PricedInput,
  type ProposalLine,
  type ScheduleItem
} from './lines';

// SPEC-PR-05. Pure: combines S1-12 formula prices, S1-13 lines and overrides, S1-15/S1-16 founder and term
// effects, the 50/50 schedule, the consent flag and the estimate line. No price or percentage constant here.
export type PickedSystem = {
  key: string;
  name: string;
  needsConsent: boolean;
  status: 'draft' | 'approved';
};

export type CatalogQuote = {
  lines: (ProposalLine & { draft: boolean })[];
  subtotal: { setupCents: number; monthlyCents: number };
  founderPercent: number | null;
  final: TermPricing;
  schedule: ScheduleItem[];
  firstHalfLine: string;
  estimateLine: string;
  flags: ConsentFlag[];
  overridden: PriceOverride[];
};

export function composeCatalogQuote(input: {
  picked: PickedSystem[];
  formula: PricedInput[];
  overrides: PriceOverride[];
  founderPercent: number | null;
  term: TermChoice;
  termDiscount6Percent: number;
  termDiscount12Percent: number;
  consentOnFile: boolean;
}): CatalogQuote {
  const names = Object.fromEntries(input.picked.map((p) => [p.key, p.name]));
  const built = buildProposalLines({
    priced: input.formula,
    names,
    overrides: input.overrides
  });
  const final = priceTerm({
    setupCents: built.totals.setupCents,
    monthlyCents: built.totals.monthlyCents,
    founderPercent: input.founderPercent,
    term: input.term,
    termDiscount6Percent: input.termDiscount6Percent,
    termDiscount12Percent: input.termDiscount12Percent,
    goLiveDate: null
  });
  return {
    lines: built.lines.map((l) => ({
      ...l,
      draft: input.picked.find((p) => p.key === l.key)?.status === 'draft'
    })),
    subtotal: built.totals,
    founderPercent: input.founderPercent,
    final,
    schedule: paymentSchedule(final.setupCents),
    firstHalfLine: FIRST_HALF_LINE,
    estimateLine: ESTIMATE_LINE,
    flags: consentFlags({
      selected: input.picked,
      consentOnFile: input.consentOnFile
    }),
    overridden: built.overridden
  };
}
