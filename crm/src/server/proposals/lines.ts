// SPEC-PR-13. Pure proposal lines and payment schedule. Prices come from the S1-12 value formula; a hand
// override needs a reason and is audited by the caller (see lines-service.ts).
export const ESTIMATE_LINE =
  'Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary.';
/** List prices are never the price a client pays; the audit sets that. */
export const LIST_PRICE_NOTE =
  'List prices are starting points. Each price is set from the client audit numbers.';
export const FIRST_HALF_LINE = 'The first half of setup is non-refundable.';

export type PricedInput = {
  key: string;
  setupCents: number;
  monthlyCents: number;
};
export type PriceOverride = {
  key: string;
  setupCents?: number;
  monthlyCents?: number;
  reason: string;
};
export type ProposalLine = {
  key: string;
  name: string;
  setupCents: number;
  monthlyCents: number;
  source: 'formula' | 'override';
  formulaSetupCents: number;
  formulaMonthlyCents: number;
};
export type ProposalLines = {
  lines: ProposalLine[];
  totals: { setupCents: number; monthlyCents: number };
  overridden: PriceOverride[];
};

const validCents = (n: number | undefined) =>
  n === undefined || (Number.isInteger(n) && n >= 0 && n <= 100_000_000);

export function buildProposalLines(input: {
  priced: PricedInput[];
  names: Record<string, string>;
  overrides: PriceOverride[];
}): ProposalLines {
  const byKey = new Map(input.priced.map((p) => [p.key, p]));
  for (const o of input.overrides) {
    if (!byKey.has(o.key)) throw new Error(`Unknown system: ${o.key}`);
    if (o.reason.trim().length < 3) throw new Error('An override needs a reason');
    if (o.setupCents === undefined && o.monthlyCents === undefined)
      throw new Error('An override changes setup or monthly');
    if (!validCents(o.setupCents) || !validCents(o.monthlyCents)) throw new Error('Invalid price');
  }
  const lines = input.priced.map((p): ProposalLine => {
    const o = input.overrides.find((x) => x.key === p.key);
    return {
      key: p.key,
      name: input.names[p.key] ?? p.key,
      setupCents: o?.setupCents ?? p.setupCents,
      monthlyCents: o?.monthlyCents ?? p.monthlyCents,
      source: o ? 'override' : 'formula',
      formulaSetupCents: p.setupCents,
      formulaMonthlyCents: p.monthlyCents
    };
  });
  return {
    lines,
    totals: {
      setupCents: lines.reduce((t, l) => t + l.setupCents, 0),
      monthlyCents: lines.reduce((t, l) => t + l.monthlyCents, 0)
    },
    overridden: input.overrides
  };
}

export type ScheduleItem = {
  label: string;
  cents: number;
  refundable: boolean;
};

/** Half at signing (non-refundable), the rest at go-live. An odd cent goes to the go-live half. */
export function paymentSchedule(setupCents: number): ScheduleItem[] {
  const first = Math.floor(setupCents / 2);
  return [
    { label: 'At signing', cents: first, refundable: false },
    { label: 'At go-live', cents: setupCents - first, refundable: true }
  ];
}
