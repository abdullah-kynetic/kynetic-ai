// SPEC-PR-12. Pure value formula: audit numbers in, per-system setup and monthly lines out. No database,
// no price constant: every anchor, rate, floor and multiple is passed in from settings (DN-19 is open).

export type AuditNumbers = {
  newLeadsPerMonth: number;
  leadToJobRateBps: number;
  missedCallsPerMonth: number;
  quotesPerMonth: number;
  quoteCloseRateBps: number;
  pastContacts: number;
  avgJobRevenueCents: number;
  locations: number;
};

export type PricedSystem = {
  key: string;
  anchorSetupCents: number;
  anchorMonthlyCents: number;
};

export type ValueSettings = {
  floorPercent: number;
  ratioCapPercent: number | null;
  tenXMultiple: number;
  extraLocationSetupPercent: number;
  extraLocationMonthlyPercent: number;
};

export type ValuePricingInput = {
  audit: AuditNumbers;
  systems: PricedSystem[];
  settings: ValueSettings;
  assumptions: Record<string, number>;
  /**
   * Share of the formula price the client actually pays after founder and term discounts, in basis points
   * (10000 = no discount). The ten-times check runs on this paid price, not the list price.
   */
  paidBps?: { setup: number; monthly: number };
};

export type Scenario = {
  liftSixMonthCents: number;
  costSixMonthCents: number;
  multiple: number;
  paybackMonths: number | null;
};

export type PricedLine = {
  key: string;
  hasValueModel: boolean;
  valueSixMonthCents: number;
  /** Part of the value another chosen system already counts (text-back inside the bundle, receptionist vs text-back). */
  overlapSixMonthCents: number;
  ratioBps: number;
  /** Price before the ten-times scale-down. */
  baseSetupCents: number;
  baseMonthlyCents: number;
  setupCents: number;
  monthlyCents: number;
  belowFloor: boolean;
};

export type ValuePricingResult = {
  lines: PricedLine[];
  totals: { setupCents: number; monthlyCents: number };
  /** Totals after founder and term discounts: what the client pays, and what the ten-times check used. */
  paid: { setupCents: number; monthlyCents: number };
  scaleBps: number;
  scenarios: {
    conservative: Scenario;
    expected: Scenario;
    optimistic: Scenario;
  };
  flag: { reason: 'below_floor_after_ten_x_check' } | null;
};

const BPS = 10_000;
const DOLLAR = 100;

type Numbers = {
  leads: number;
  ltj: number;
  missed: number;
  quotes: number;
  close: number;
  past: number;
  job: number;
};

/** Six-month conservative lift in cents for one system, or null when no value model exists for the key. */
function sixMonthValue(key: string, n: Numbers, a: Record<string, number>): number | null {
  const jobsPerMonthFromLeads = n.leads * (n.ltj / BPS);
  const speed = jobsPerMonthFromLeads * ((a.speed_to_lead_uplift_bps ?? 0) / BPS) * 6;
  const missed = n.missed * ((a.missed_call_recovery_bps ?? 0) / BPS) * (n.ltj / BPS) * 6;
  const quote = n.quotes * (1 - n.close / BPS) * ((a.quote_followup_recovery_bps ?? 0) / BPS) * 6;
  const react = n.past * ((a.reactivation_rate_bps ?? 0) / BPS);
  const review = jobsPerMonthFromLeads * ((a.review_requests_uplift_bps ?? 0) / BPS) * 6;
  // Conservative: SEO only counts the months it has been working (seo_effective_months of the six).
  const seo =
    n.leads * ((a.seo_lead_uplift_bps ?? 0) / BPS) * (n.ltj / BPS) * (a.seo_effective_months ?? 0);
  const receptionist = n.missed * ((a.ai_receptionist_recovery_bps ?? 0) / BPS) * (n.ltj / BPS) * 6;
  // Estimate appointments are about one per quote; reminders save a share of the no-shows, and a saved
  // appointment only becomes a job at the quote close rate.
  const reminders =
    n.quotes *
    ((a.estimate_noshow_rate_bps ?? 0) / BPS) *
    ((a.estimate_reminder_cut_bps ?? 0) / BPS) *
    (n.close / BPS) *
    6;
  const referral = jobsPerMonthFromLeads * ((a.referral_request_uplift_bps ?? 0) / BPS) * 6;
  const calculator =
    n.leads * ((a.quote_calculator_lead_uplift_bps ?? 0) / BPS) * (n.ltj / BPS) * 6;
  const jobs: Record<string, number> = {
    speed_to_lead: speed,
    missed_call_textback: missed,
    speed_to_lead_bundle: speed + missed,
    quote_followup: quote,
    reactivation: react,
    review_requests: review,
    full_seo: seo,
    ai_receptionist: receptionist,
    estimate_reminders: reminders,
    referral_requests: referral,
    quote_calculator: calculator
  };
  return key in jobs ? jobs[key]! * n.job : null;
}

export const VALUE_MODEL_KEYS = [
  'speed_to_lead',
  'missed_call_textback',
  'speed_to_lead_bundle',
  'quote_followup',
  'reactivation',
  'review_requests',
  'full_seo',
  'ai_receptionist',
  'estimate_reminders',
  'referral_requests',
  'quote_calculator'
] as const;

/** The missed-call part of a bundled or separate text-back system, in cents (six months). */
function missedValue(n: Numbers, a: Record<string, number>): number {
  return sixMonthValue('missed_call_textback', n, a) ?? 0;
}

const wholeDollars = (cents: number) => Math.round(cents / DOLLAR) * DOLLAR;

export function computeValuePricing(input: ValuePricingInput): ValuePricingResult {
  const { audit, systems, settings, assumptions: a } = input;
  const n: Numbers = {
    leads: audit.newLeadsPerMonth,
    ltj: audit.leadToJobRateBps,
    missed: audit.missedCallsPerMonth,
    quotes: audit.quotesPerMonth,
    close: audit.quoteCloseRateBps,
    past: audit.pastContacts,
    job: audit.avgJobRevenueCents
  };
  const typical: Numbers = {
    leads: a.typical_new_leads ?? 0,
    ltj: a.typical_lead_to_job_bps ?? 0,
    missed: a.typical_missed_calls ?? 0,
    quotes: a.typical_quotes ?? 0,
    close: a.typical_quote_close_bps ?? 0,
    past: a.typical_past_contacts ?? 0,
    job: a.typical_avg_job_cents ?? 0
  };
  const extra = Math.max(0, audit.locations - 1);
  const setupMult = 1 + (extra * settings.extraLocationSetupPercent) / 100;
  const monthlyMult = 1 + (extra * settings.extraLocationMonthlyPercent) / 100;
  const floorBps = settings.floorPercent * 100;
  const capBps = settings.ratioCapPercent === null ? null : settings.ratioCapPercent * 100;

  const draft = systems.map((s) => {
    const value = sixMonthValue(s.key, n, a);
    const typicalValue = sixMonthValue(s.key, typical, a);
    let ratioBps = BPS;
    if (value !== null && typicalValue) ratioBps = (value / typicalValue) * BPS;
    ratioBps = Math.max(floorBps, ratioBps);
    if (capBps !== null) ratioBps = Math.min(capBps, ratioBps);
    return {
      s,
      value,
      ratioBps,
      baseSetup: wholeDollars((s.anchorSetupCents * ratioBps * setupMult) / BPS),
      baseMonthly: wholeDollars((s.anchorMonthlyCents * ratioBps * monthlyMult) / BPS),
      floorSetup: (s.anchorSetupCents * floorBps * setupMult) / BPS,
      floorMonthly: (s.anchorMonthlyCents * floorBps * monthlyMult) / BPS
    };
  });

  // No double counting in the lift: text-back inside the bundle is counted once, and the AI receptionist
  // only adds what the text-back systems do not already recover. Prices still use each system's own value.
  const keys = new Set(systems.map((s) => s.key));
  const textBack = keys.has('speed_to_lead_bundle') || keys.has('missed_call_textback');
  const overlapOf = (key: string, value: number | null): number => {
    if (value === null) return 0;
    if (key === 'missed_call_textback' && keys.has('speed_to_lead_bundle')) return value;
    if (key === 'ai_receptionist' && textBack) return Math.min(value, missedValue(n, a));
    return 0;
  };
  const lift6 = draft.reduce((t, d) => t + (d.value ?? 0) - overlapOf(d.s.key, d.value), 0);
  const paidSetupBps = input.paidBps?.setup ?? BPS;
  const paidMonthlyBps = input.paidBps?.monthly ?? BPS;
  // The ten-times check runs on the price the client pays, after founder and term discounts.
  const paidOf = (setup: number, monthly: number) => ({
    setupCents: Math.round((setup * paidSetupBps) / BPS),
    monthlyCents: Math.round((monthly * paidMonthlyBps) / BPS)
  });
  const baseCost6 = draft.reduce((t, d) => {
    const p = paidOf(d.baseSetup, d.baseMonthly);
    return t + p.setupCents + 6 * p.monthlyCents;
  }, 0);
  const scale = baseCost6 === 0 ? 1 : Math.min(1, lift6 / (settings.tenXMultiple * baseCost6));
  const scaled = scale < 1;
  const down = (c: number) => (scaled ? Math.floor((c * scale) / DOLLAR) * DOLLAR : c);

  const lines: PricedLine[] = draft.map((d) => {
    const setupCents = down(d.baseSetup);
    const monthlyCents = down(d.baseMonthly);
    return {
      key: d.s.key,
      hasValueModel: d.value !== null,
      valueSixMonthCents: Math.round(d.value ?? 0),
      overlapSixMonthCents: Math.round(overlapOf(d.s.key, d.value)),
      ratioBps: Math.round(d.ratioBps),
      baseSetupCents: d.baseSetup,
      baseMonthlyCents: d.baseMonthly,
      setupCents,
      monthlyCents,
      belowFloor: scaled && (setupCents < d.floorSetup || monthlyCents < d.floorMonthly)
    };
  });
  const totals = {
    setupCents: lines.reduce((t, l) => t + l.setupCents, 0),
    monthlyCents: lines.reduce((t, l) => t + l.monthlyCents, 0)
  };
  const paid = paidOf(totals.setupCents, totals.monthlyCents);
  const cost6 = paid.setupCents + 6 * paid.monthlyCents;
  const scenario = (multBps: number): Scenario => {
    const lift = Math.round((lift6 * multBps) / BPS);
    const monthlyLift = lift / 6;
    return {
      liftSixMonthCents: lift,
      costSixMonthCents: cost6,
      multiple: cost6 === 0 ? 0 : lift / cost6,
      paybackMonths:
        monthlyLift > paid.monthlyCents
          ? Math.round((paid.setupCents / (monthlyLift - paid.monthlyCents)) * 100) / 100
          : null
    };
  };
  return {
    lines,
    totals,
    paid,
    scaleBps: Math.floor(scale * BPS),
    scenarios: {
      conservative: scenario(BPS),
      expected: scenario(a.scenario_expected_bps ?? BPS),
      optimistic: scenario(a.scenario_optimistic_bps ?? BPS)
    },
    flag: lines.some((l) => l.belowFloor) ? { reason: 'below_floor_after_ten_x_check' } : null
  };
}
