// SPEC-3-08 section 3. Pure arithmetic for usage rebilling, in integer micros (millionths of a dollar)
// and basis points (1 percent = 100). No float touches money. Costs are summed for the whole month first
// and turned into cents once, round half up, so per-day rounding never accumulates. Nothing here has a
// default price, markup or allowance: every number comes from a rule an admin typed.

export const METERS = ['voice_minutes', 'sms', 'email', 'llm'] as const;
export type Meter = (typeof METERS)[number];
export const MODES = ['pass_through', 'markup_pct', 'per_unit', 'included_then_overage'] as const;
export type RebillMode = (typeof MODES)[number];

export type RebillRuleNumbers = {
  mode: RebillMode;
  markupBps: number | null;
  unitPriceMicros: number | null;
  includedUnits: number | null;
  minimumChargeMinor: number | null;
};

/** One day of `usage_daily`, the columns rebilling reads. */
export type UsageDay = {
  day: string;
  callSeconds: number;
  callCostCents: number;
  smsCount: number;
  emailCount: number;
  messageCostCents: number;
  llmCostMicros: number;
  costUnknown: boolean;
};

export type MeterTotal = { meter: Meter; units: bigint; costMicros: bigint };

const MICROS_PER_CENT = BigInt(10_000);

/** Micros to cents, round half up (away from zero for a negative adjustment). */
export function microsToMinor(micros: bigint): bigint {
  const half = BigInt(5_000);
  if (micros >= BigInt(0)) return (micros + half) / MICROS_PER_CENT;
  return -((-micros + half) / MICROS_PER_CENT);
}

/**
 * Month totals per meter from the known-cost days. Minutes are the ceiling of the month's total seconds
 * over 60 (carrier convention, OQ-3-14). Message cost is one column for SMS and email together, so it is
 * counted on the SMS meter; email has no stored cost of its own (notes in BUILD-NOTES-T3-E.md).
 */
export function monthTotals(days: UsageDay[]): MeterTotal[] {
  let seconds = BigInt(0);
  let callCost = BigInt(0);
  let sms = BigInt(0);
  let email = BigInt(0);
  let messageCost = BigInt(0);
  let llm = BigInt(0);
  for (const d of days) {
    seconds += BigInt(d.callSeconds);
    callCost += BigInt(d.callCostCents) * MICROS_PER_CENT;
    sms += BigInt(d.smsCount);
    email += BigInt(d.emailCount);
    messageCost += BigInt(d.messageCostCents) * MICROS_PER_CENT;
    llm += BigInt(d.llmCostMicros);
  }
  const minutes = (seconds + BigInt(59)) / BigInt(60);
  return [
    { meter: 'voice_minutes', units: minutes, costMicros: callCost },
    { meter: 'sms', units: sms, costMicros: messageCost },
    { meter: 'email', units: email, costMicros: BigInt(0) },
    // LLM usage is measured only as cost, so its "units" are the cost in micros.
    { meter: 'llm', units: llm, costMicros: llm }
  ];
}

/** What one rule bills for one meter's month, in micros, before the single rounding to cents. */
export function billedMicros(rule: RebillRuleNumbers, units: bigint, costMicros: bigint): bigint {
  switch (rule.mode) {
    case 'pass_through':
      return costMicros;
    case 'markup_pct': {
      const bps = BigInt(rule.markupBps ?? 0);
      const scaled = costMicros * (BigInt(10_000) + bps);
      return (scaled + BigInt(5_000)) / BigInt(10_000);
    }
    case 'per_unit':
      return units * BigInt(rule.unitPriceMicros ?? 0);
    case 'included_then_overage': {
      const over = units - BigInt(rule.includedUnits ?? 0);
      return over > BigInt(0) ? over * BigInt(rule.unitPriceMicros ?? 0) : BigInt(0);
    }
  }
}

/** Cents billed for one meter: one rounding of the month's micros, then the rule's minimum charge. */
export function billedMinor(rule: RebillRuleNumbers, units: bigint, costMicros: bigint): bigint {
  const cents = microsToMinor(billedMicros(rule, units, costMicros));
  const min = BigInt(rule.minimumChargeMinor ?? 0);
  return cents < min ? min : cents;
}

const UNIT_WORD: Record<Meter, string> = {
  voice_minutes: 'minutes',
  sms: 'texts',
  email: 'emails',
  llm: 'AI cost micros'
};

const dollars = (minor: bigint) => {
  const neg = minor < BigInt(0);
  const abs = neg ? -minor : minor;
  const s = `$${(abs / BigInt(100)).toLocaleString('en-US')}.${String(abs % BigInt(100)).padStart(2, '0')}`;
  return neg ? `-${s}` : s;
};
const microDollars = (micros: bigint) => `$${(Number(micros) / 1_000_000).toFixed(6)}`;

/** The rule in words, as the admin types it back to activate it. */
export function describeRule(meter: Meter, r: RebillRuleNumbers): string {
  const min =
    r.minimumChargeMinor != null && r.minimumChargeMinor > 0
      ? `, minimum ${dollars(BigInt(r.minimumChargeMinor))}`
      : '';
  switch (r.mode) {
    case 'pass_through':
      return `${meter}: pass through our cost${min}`;
    case 'markup_pct':
      return `${meter}: our cost plus ${(Number(r.markupBps) / 100).toFixed(2)}%${min}`;
    case 'per_unit':
      return `${meter}: ${microDollars(BigInt(r.unitPriceMicros ?? 0))} per unit${min}`;
    case 'included_then_overage':
      return `${meter}: ${r.includedUnits} units included, then ${microDollars(BigInt(r.unitPriceMicros ?? 0))} per unit${min}`;
  }
}

/** The explanation sentence on a line. Numbers only, never names or message content. */
export function explainLine(
  meter: Meter,
  units: bigint,
  costMicros: bigint,
  billed: bigint,
  ruleText: string
): string {
  const unitCost =
    units > BigInt(0) && meter !== 'llm'
      ? `, cost ${(Number(costMicros) / Number(units) / 10_000).toFixed(2)} cents each`
      : '';
  const amount =
    meter === 'llm' ? `AI usage` : `${units.toLocaleString('en-US')} ${UNIT_WORD[meter]}`;
  return `${amount}${unitCost}, our cost ${dollars(microsToMinor(costMicros))}, rule "${ruleText}", billed ${dollars(billed)}`;
}

export { dollars as formatMinor };
