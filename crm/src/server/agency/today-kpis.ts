import { dealColumn } from './pipeline';
import { currentPacificMonth, pacificMonth } from './pacific-time';

/**
 * The seven numbers on the agency Today screen (DN-17). Every value is computed from rows in the
 * agency workspace. A rate with nothing to divide by is null, never 0 and never a made-up figure.
 */
export type AgencyKpiInput = {
  now: Date;
  contracts: readonly { status: string; signedOn: string | null }[];
  calls: readonly { outcome: string; loggedAt: string }[];
  /** Non-cancelled audit-call appointments (service slug `audit`), by when they were booked. SPEC-2-11-A9. */
  auditBookings: readonly { createdAt: string }[];
  /** Live (not deleted) deals with their stored stage name. */
  deals: readonly { dealId: string; stageName: string }[];
  /** Monthly price per deal from agency_deal_terms. */
  terms: readonly { dealId: string; monthlyCents: number | null }[];
  /** Manual revenue entries that are not deleted. */
  revenue: readonly { receivedOn: string; cents: number }[];
  /** Client ids whose lifecycle stage is At risk. */
  atRiskClients: number;
};

export type AgencyKpis = {
  signedThisWeek: number;
  callsToAuditBooked: { booked: number; calls: number };
  auditToProposal: { numerator: number; denominator: number; rate: number | null };
  proposalToSigned: { numerator: number; denominator: number; rate: number | null };
  mrrCents: number;
  cashCollectedMonthCents: number;
  clientsAtRisk: number;
};

const PACIFIC_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

/** Pacific calendar day (YYYY-MM-DD) of an instant. */
export function pacificDay(value: string | Date): string {
  return PACIFIC_DAY.format(typeof value === 'string' ? new Date(value) : value);
}

function dayNumber(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Math.floor(Date.UTC(y!, m! - 1, d!) / 86_400_000);
}

const rate = (numerator: number, denominator: number) =>
  denominator > 0 ? numerator / denominator : null;

export function computeAgencyKpis(input: AgencyKpiInput): AgencyKpis {
  const today = dayNumber(pacificDay(input.now));
  const inLast7Days = (day: string) => {
    const age = today - dayNumber(day);
    return age >= 0 && age < 7;
  };

  const signedThisWeek = input.contracts.filter(
    (c) => c.status === 'signed' && c.signedOn !== null && inLast7Days(c.signedOn)
  ).length;

  const weekCalls = input.calls.filter((c) => inLast7Days(pacificDay(c.loggedAt)));
  const callsToAuditBooked = {
    booked: input.auditBookings.filter((b) => inLast7Days(pacificDay(b.createdAt))).length,
    calls: weekCalls.length
  };

  let auditPending = 0;
  let proposal = 0;
  let won = 0;
  for (const deal of input.deals) {
    const where = dealColumn(deal.stageName);
    if (where === 'audit_pending') auditPending += 1;
    else if (where === 'proposal') proposal += 1;
    else if (where === 'won') won += 1;
  }
  const auditDenominator = auditPending + proposal + won;
  const proposalDenominator = proposal + won;

  const wonIds = new Set(
    input.deals.filter((d) => dealColumn(d.stageName) === 'won').map((d) => d.dealId)
  );
  const mrrCents = input.terms
    .filter((t) => wonIds.has(t.dealId) && t.monthlyCents !== null)
    .reduce((sum, t) => sum + (t.monthlyCents ?? 0), 0);

  const month = currentPacificMonth(input.now);
  const cashCollectedMonthCents = input.revenue
    .filter((r) => pacificMonth(r.receivedOn) === month)
    .reduce((sum, r) => sum + r.cents, 0);

  return {
    signedThisWeek,
    callsToAuditBooked,
    auditToProposal: {
      numerator: proposal + won,
      denominator: auditDenominator,
      rate: rate(proposal + won, auditDenominator)
    },
    proposalToSigned: {
      numerator: won,
      denominator: proposalDenominator,
      rate: rate(won, proposalDenominator)
    },
    mrrCents,
    cashCollectedMonthCents,
    clientsAtRisk: input.atRiskClients
  };
}

export type AgencyKpiTile = { label: string; value: string; note: string; attention?: boolean };

const percent = (r: number | null) => (r === null ? 'No data yet' : `${Math.round(r * 100)}%`);
const usd = (cents: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0
  }).format(cents / 100);

/** Display strings for the seven tiles, in the order of DN-17. */
export function agencyKpiTiles(k: AgencyKpis): AgencyKpiTile[] {
  return [
    { label: 'Signed this week', value: String(k.signedThisWeek), note: 'last 7 days' },
    {
      label: 'Calls to audit booked',
      value: String(k.callsToAuditBooked.booked),
      note: `booked in 7 days, ${k.callsToAuditBooked.calls} calls logged`
    },
    {
      label: 'Audit to proposal',
      value: percent(k.auditToProposal.rate),
      note: `${k.auditToProposal.numerator} of ${k.auditToProposal.denominator} deals`
    },
    {
      label: 'Proposal to signed',
      value: percent(k.proposalToSigned.rate),
      note: `${k.proposalToSigned.numerator} of ${k.proposalToSigned.denominator} deals`
    },
    { label: 'MRR', value: usd(k.mrrCents), note: 'monthly, signed deals' },
    {
      label: 'Cash collected',
      value: usd(k.cashCollectedMonthCents),
      note: 'this month'
    },
    {
      label: 'Clients at risk',
      value: String(k.clientsAtRisk),
      note: 'on the clients board',
      attention: k.clientsAtRisk > 0
    }
  ];
}
