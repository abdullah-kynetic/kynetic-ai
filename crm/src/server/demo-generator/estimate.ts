import { ESTIMATE_DISCLAIMER, ESTIMATE_NOT_CONFIRMED, type ProblemId } from './constants';

// Dollar estimates (problem-signal-map section 3). Nothing here invents a number: a figure is shown
// only when every input has a public source, an audit number from the owner, or a labeled benchmark
// range. Otherwise the card says "Dollar estimate: not confirmed".

export type InputKind = 'audit' | 'benchmark' | 'assumption';
export type EstimateInput = {
  label: string;
  /** Text shown for the input, for example "$20,000" or "20% to 30%". */
  display: string;
  kind: InputKind;
  source: string;
};
export type Estimate = {
  status: 'estimated' | 'not_confirmed';
  /** Always the word "Estimate" for a figure; "Dollar estimate: not confirmed" otherwise. */
  label: string;
  /** For example "About $3,000 to $4,500 a month". Null when not confirmed. */
  headline: string | null;
  low: number | null;
  high: number | null;
  formula: string;
  inputs: EstimateInput[];
  assumptions: string[];
  /** A non-dollar public fact that supports the problem, when no dollar figure is possible. */
  context: string | null;
  disclaimer: string;
};

/** Numbers the owner gave on the audit call. Optional; without them most problems stay "not confirmed". */
export type AuditInputs = Partial<{
  leadsPerMonth: number;
  callsPerMonth: number;
  quotesPerMonth: number;
  pastCustomerCount: number;
  missedEstimateVisitsPerMonth: number;
  averageJob: number;
  closeRatePercent: number;
}>;

const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const range = (lo: number, hi: number) =>
  Math.round(lo) === Math.round(hi) ? `about ${usd(lo)}` : `${usd(lo)} to ${usd(hi)}`;

// Public benchmarks, each with its source and strength (Kynetic pricing and ROI research, Dec 18, 2026).
const BENCH = {
  medianJob: {
    value: 20000,
    source: '2026 U.S. Houzz & Home Study, median renovation spend (strong)'
  },
  closeLow: {
    value: 0.2,
    source:
      'Remodeling close rate on qualified proposals, 20% to 30% average (secondary source, weak to medium)'
  },
  closeHigh: {
    value: 0.3,
    source:
      'Remodeling close rate on qualified proposals, 20% to 30% average (secondary source, weak to medium)'
  },
  neverResponded: {
    value: 0.23,
    source: 'HBR 2011, 2,241 audited companies: 23% never responded to a web lead (strong study)'
  },
  callsMissed: {
    value: 0.38,
    source: 'Clockwork 2026 contractor audit: 38% of calls missed (vendor study, weak to medium)'
  },
  reactivation: {
    value: 0.013,
    source:
      'Texas electrical and HVAC case: 3,076 past customers texted, 39 jobs booked, about 1.3% (single vendor case, smaller tickets, weak to medium)'
  },
  followupLiftLow: {
    value: 0.1,
    source:
      'Close rate below 20% with little follow-up versus 30% to 40% with structured follow-up (secondary source, weak)'
  },
  followupLiftHigh: {
    value: 0.2,
    source:
      'Close rate below 20% with little follow-up versus 30% to 40% with structured follow-up (secondary source, weak)'
  }
};

const NOT_CONFIRMED_CONTEXT: Partial<Record<ProblemId, string>> = {
  P5: 'BrightLocal 2026: 97% of consumers read local reviews. No dollar figure is confirmed for remodelers.',
  P6: 'BrightLocal 2026: 97% of consumers read local reviews. No dollar figure is confirmed for remodelers.',
  P7: 'The PageSpeed or booking-path result is the proof. A conversion impact in dollars is not confirmed.',
  P8: 'The PageSpeed result is the proof. A conversion impact in dollars is not confirmed.',
  P9: 'Competitor ad activity shows paid demand exists. No dollar claim is made before knowing the ad budget.',
  P10: 'No dollar figure is confirmed for a profile or search upside.',
  P11: 'No dollar figure is confirmed for referral requests.',
  P13: 'No dollar figure is confirmed for local search or AI answer visibility.',
  P14: 'No dollar figure is confirmed for office capacity.'
};

function notConfirmed(problem: ProblemId, why: string): Estimate {
  return {
    status: 'not_confirmed',
    label: ESTIMATE_NOT_CONFIRMED,
    headline: null,
    low: null,
    high: null,
    formula: '',
    inputs: [],
    assumptions: [why],
    context: NOT_CONFIRMED_CONTEXT[problem] ?? null,
    disclaimer: ESTIMATE_DISCLAIMER
  };
}

type Money = { low: number; high: number };

function done(
  formula: string,
  inputs: EstimateInput[],
  assumptions: string[],
  m: Money,
  unit: string
): Estimate {
  return {
    status: 'estimated',
    label: 'Estimate',
    headline: `${range(m.low, m.high)} ${unit}`,
    low: Math.round(m.low),
    high: Math.round(m.high),
    formula,
    inputs,
    assumptions,
    context: null,
    disclaimer: ESTIMATE_DISCLAIMER
  };
}

/** Average job: the owner's number, else the sourced median. */
function jobInput(a: AuditInputs): { value: number; input: EstimateInput; assumptions: string[] } {
  if (a.averageJob && a.averageJob > 0)
    return {
      value: a.averageJob,
      input: {
        label: 'Average job',
        display: usd(a.averageJob),
        kind: 'audit',
        source: 'Your audit numbers'
      },
      assumptions: []
    };
  return {
    value: BENCH.medianJob.value,
    input: {
      label: 'Average job',
      display: usd(BENCH.medianJob.value),
      kind: 'benchmark',
      source: BENCH.medianJob.source
    },
    assumptions: [
      'Average job uses the national median renovation spend until you give us your own number.'
    ]
  };
}

function closeInputs(a: AuditInputs): {
  lo: number;
  hi: number;
  input: EstimateInput;
  assumptions: string[];
} {
  if (a.closeRatePercent && a.closeRatePercent > 0) {
    const r = a.closeRatePercent / 100;
    return {
      lo: r,
      hi: r,
      input: {
        label: 'Close rate',
        display: `${a.closeRatePercent}%`,
        kind: 'audit',
        source: 'Your audit numbers'
      },
      assumptions: []
    };
  }
  return {
    lo: BENCH.closeLow.value,
    hi: BENCH.closeHigh.value,
    input: {
      label: 'Close rate',
      display: '20% to 30%',
      kind: 'benchmark',
      source: BENCH.closeLow.source
    },
    assumptions: ['Close rate uses a benchmark range until you give us your own number.']
  };
}

const auditIn = (label: string, n: number): EstimateInput => ({
  label,
  display: n.toLocaleString('en-US'),
  kind: 'audit',
  source: 'Your audit numbers'
});

/** Builds the estimate for one problem. Never invents a number; see the file header. */
export function buildEstimate(problem: ProblemId, audit: AuditInputs = {}): Estimate {
  const job = jobInput(audit);
  const close = closeInputs(audit);

  switch (problem) {
    case 'P1': {
      if (!audit.leadsPerMonth)
        return notConfirmed(
          problem,
          'Leads per month are not known yet. They come from the audit call.'
        );
      const lost = audit.leadsPerMonth * BENCH.neverResponded.value;
      return done(
        'Leads a month x share never answered x close rate x average job',
        [
          auditIn('Leads a month', audit.leadsPerMonth),
          {
            label: 'Share of leads never answered',
            display: '23%',
            kind: 'benchmark',
            source: BENCH.neverResponded.source
          },
          close.input,
          job.input
        ],
        [
          'Assumes leads that are never answered would have closed at the average close rate.',
          'The study measures contact and qualification, not signed jobs; turning that into jobs is an assumption.',
          ...close.assumptions,
          ...job.assumptions
        ],
        { low: lost * close.lo * job.value, high: lost * close.hi * job.value },
        'a month'
      );
    }
    case 'P2': {
      if (!audit.callsPerMonth)
        return notConfirmed(
          problem,
          'Calls per month are not known yet. They come from the audit call.'
        );
      const missed = audit.callsPerMonth * BENCH.callsMissed.value;
      return done(
        'Calls a month x share missed x close rate x average job',
        [
          auditIn('Calls a month', audit.callsPerMonth),
          {
            label: 'Share of calls missed',
            display: '38%',
            kind: 'benchmark',
            source: BENCH.callsMissed.source
          },
          close.input,
          job.input
        ],
        [
          'Assumes a missed call is a new customer call that would book at the average close rate.',
          'The missed-call share comes from a vendor study of contractors, not from your phone records.',
          ...close.assumptions,
          ...job.assumptions
        ],
        { low: missed * close.lo * job.value, high: missed * close.hi * job.value },
        'a month'
      );
    }
    case 'P3': {
      if (!audit.quotesPerMonth)
        return notConfirmed(
          problem,
          'Quotes per month are not known yet. They come from the audit call.'
        );
      return done(
        'Quotes a month x close-rate lift from follow-up x average job',
        [
          auditIn('Quotes a month', audit.quotesPerMonth),
          {
            label: 'Close-rate lift from structured follow-up',
            display: '10 to 20 points',
            kind: 'benchmark',
            source: BENCH.followupLiftLow.source
          },
          job.input
        ],
        [
          'Assumes structured follow-up lifts the close rate by 10 to 20 points. This benchmark is a weak, secondary source.',
          ...job.assumptions
        ],
        {
          low: audit.quotesPerMonth * BENCH.followupLiftLow.value * job.value,
          high: audit.quotesPerMonth * BENCH.followupLiftHigh.value * job.value
        },
        'a month'
      );
    }
    case 'P4': {
      if (!audit.pastCustomerCount)
        return notConfirmed(
          problem,
          'The size of the past-customer list is not known yet. It comes from the audit call.'
        );
      return done(
        'Past customers x share who book x average job',
        [
          auditIn('Past customers', audit.pastCustomerCount),
          {
            label: 'Share who book',
            display: '1.3%',
            kind: 'benchmark',
            source: BENCH.reactivation.source
          },
          job.input
        ],
        [
          'The 1.3% comes from one vendor case with smaller job sizes. No remodeling-specific rate was found.',
          'One-time figure for the first campaign, not a monthly figure.',
          ...job.assumptions
        ],
        {
          low: audit.pastCustomerCount * BENCH.reactivation.value * job.value,
          high: audit.pastCustomerCount * BENCH.reactivation.value * job.value
        },
        'one time'
      );
    }
    case 'P12': {
      if (!audit.missedEstimateVisitsPerMonth)
        return notConfirmed(
          problem,
          'Missed estimate visits are not known yet. They come from the audit call.'
        );
      return done(
        'Missed estimate visits a month x close rate x average job',
        [
          auditIn('Missed estimate visits a month', audit.missedEstimateVisitsPerMonth),
          close.input,
          job.input
        ],
        [
          'Assumes a reminder saves a missed visit. No public benchmark for the share saved was found.',
          ...close.assumptions,
          ...job.assumptions
        ],
        {
          low: audit.missedEstimateVisitsPerMonth * close.lo * job.value,
          high: audit.missedEstimateVisitsPerMonth * close.hi * job.value
        },
        'a month'
      );
    }
    default:
      return notConfirmed(
        problem,
        'There is no sourced basis for a dollar figure on this problem yet.'
      );
  }
}

/** Every dollar amount a person can see goes through here, so the label can never be left off. */
export function labeledMoney(amount: number, label: 'Estimate' | 'Sample'): string {
  return `${usd(amount)} (${label.toLowerCase()})`;
}
