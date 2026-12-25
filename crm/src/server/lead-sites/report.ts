import { maskPhone, REFERRAL_DISCLOSURE } from './config';
import type { LeadSiteCallStatus } from './calls';

// Monthly proof report for one lead site: what the site produced, in numbers a local owner can check. Pure:
// the service reads the rows, this builds the page and the CSV. Anything that is not a count is labeled an
// estimate and shows its inputs.

export type ReportCall = {
  startedAt: string;
  durationS: number;
  status: LeadSiteCallStatus;
  callerE164: string | null;
};
export type ReportLead = { createdAt: string };
export type ReportRank = {
  keyword: string;
  location: string;
  first: number | null;
  last: number | null;
  change: number | null;
};

export type ProofReportInput = {
  siteName: string;
  serviceLabel: string;
  town: string;
  state: string;
  /** First day of the month, YYYY-MM-01. */
  period: string;
  calls: ReportCall[];
  leads: ReportLead[];
  ranks: ReportRank[];
  avgJobValueCents: number;
  assumedCloseRatePct: number;
  renter: { name: string; monthlyFeeCents: number } | null;
  trackingStatus: 'placeholder' | 'provisioned';
  /** True when numbers come from seeded sample rows, not a live number. */
  sample: boolean;
};

export type ProofReport = {
  siteName: string;
  period: string;
  periodLabel: string;
  sample: boolean;
  trackingStatus: 'placeholder' | 'provisioned';
  calls: {
    total: number;
    answered: number;
    missed: number;
    answerRatePct: number | null;
    avgAnsweredSeconds: number | null;
  };
  formLeads: number;
  totalOpportunities: number;
  topKeywords: {
    keyword: string;
    location: string;
    position: number | null;
    change: number | null;
  }[];
  estimate: {
    label: 'Estimate';
    assumedCloseRatePct: number;
    avgJobValueCents: number;
    expectedJobs: number;
    valueCents: number;
    basis: string;
  };
  renter: { name: string; monthlyFeeCents: number; valueToFeeRatio: number | null } | null;
  callRows: { when: string; durationS: number; status: LeadSiteCallStatus; caller: string }[];
  notes: string[];
};

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
];

export function periodLabel(period: string): string {
  const [y, m] = period.split('-');
  return `${MONTHS[Number(m) - 1] ?? '?'} ${y}`;
}

export function buildProofReport(i: ProofReportInput): ProofReport {
  const answered = i.calls.filter((c) => c.status === 'answered');
  const missed = i.calls.length - answered.length;
  const opportunities = i.calls.length + i.leads.length;
  const expectedJobs =
    Math.round((((answered.length + i.leads.length) * i.assumedCloseRatePct) / 100) * 10) / 10;
  const valueCents = Math.round(expectedJobs * i.avgJobValueCents);
  const topKeywords = i.ranks
    .toSorted((a, b) => (a.last ?? 101) - (b.last ?? 101))
    .slice(0, 5)
    .map((r) => ({ keyword: r.keyword, location: r.location, position: r.last, change: r.change }));
  const notes = [
    `Estimate only. It assumes ${i.assumedCloseRatePct}% of answered calls and form requests become a job at an average of ${money(i.avgJobValueCents)}. Real results depend on the provider.`,
    REFERRAL_DISCLOSURE,
    'Rankings change often and are not guaranteed.'
  ];
  if (i.sample)
    notes.unshift('Sample data. These rows were generated for a demo, not from real callers.');
  if (i.trackingStatus === 'placeholder')
    notes.push('The tracking number is a placeholder, so no real calls are counted yet.');
  return {
    siteName: i.siteName,
    period: i.period,
    periodLabel: periodLabel(i.period),
    sample: i.sample,
    trackingStatus: i.trackingStatus,
    calls: {
      total: i.calls.length,
      answered: answered.length,
      missed,
      answerRatePct: i.calls.length ? Math.round((answered.length / i.calls.length) * 100) : null,
      avgAnsweredSeconds: answered.length
        ? Math.round(answered.reduce((s, c) => s + c.durationS, 0) / answered.length)
        : null
    },
    formLeads: i.leads.length,
    totalOpportunities: opportunities,
    topKeywords,
    estimate: {
      label: 'Estimate',
      assumedCloseRatePct: i.assumedCloseRatePct,
      avgJobValueCents: i.avgJobValueCents,
      expectedJobs,
      valueCents,
      basis: `${answered.length} answered calls + ${i.leads.length} form requests, times ${i.assumedCloseRatePct}%, times ${money(i.avgJobValueCents)}`
    },
    renter: i.renter
      ? {
          ...i.renter,
          valueToFeeRatio:
            i.renter.monthlyFeeCents > 0
              ? Math.round((valueCents / i.renter.monthlyFeeCents) * 10) / 10
              : null
        }
      : null,
    callRows: i.calls
      .toSorted((a, b) => a.startedAt.localeCompare(b.startedAt))
      .map((c) => ({
        when: c.startedAt,
        durationS: c.durationS,
        status: c.status,
        caller: maskPhone(c.callerE164)
      })),
    notes
  };
}

export function money(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A CSV cell that cannot run as a formula in a spreadsheet. */
export function csvCell(v: string | number): string {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** One export: summary lines, then every call. Caller numbers are masked here too. */
export function proofReportCsv(r: ProofReport): string {
  const rows: (string | number)[][] = [
    ['Proof report', r.siteName, r.periodLabel],
    ['Data', r.sample ? 'Sample data' : 'Live data'],
    ['Calls', r.calls.total],
    ['Answered', r.calls.answered],
    ['Missed', r.calls.missed],
    ['Form requests', r.formLeads],
    ['Estimated jobs (estimate)', r.estimate.expectedJobs],
    ['Estimated job value USD (estimate)', Math.round(r.estimate.valueCents / 100)],
    ['Estimate basis', r.estimate.basis],
    [],
    ['Keyword', 'Location', 'Position', 'Change'],
    ...r.topKeywords.map((k) => [
      k.keyword,
      k.location,
      k.position ?? 'not in top 100',
      k.change ?? ''
    ]),
    [],
    ['Call time (UTC)', 'Seconds', 'Result', 'Caller (masked)'],
    ...r.callRows.map((c) => [c.when, c.durationS, c.status, c.caller])
  ];
  return rows.map((row) => row.map(csvCell).join(',')).join('\n') + '\n';
}

/** A clean standalone page, safe to print or show a local owner. All text is escaped. */
export function proofReportHtml(r: ProofReport): string {
  const kw = r.topKeywords.length
    ? `<table><thead><tr><th>Keyword</th><th>Position</th><th>Change</th></tr></thead><tbody>${r.topKeywords
        .map(
          (k) =>
            `<tr><td>${esc(k.keyword)} in ${esc(k.location)}</td><td>${k.position ?? 'not in top 100'}</td><td>${k.change === null ? '' : k.change > 0 ? `up ${k.change}` : k.change < 0 ? `down ${-k.change}` : 'no change'}</td></tr>`
        )
        .join('')}</tbody></table>`
    : '<p>No rank checks were run this month.</p>';
  const calls = r.callRows.length
    ? `<table><thead><tr><th>When (UTC)</th><th>Caller</th><th>Seconds</th><th>Result</th></tr></thead><tbody>${r.callRows
        .map(
          (c) =>
            `<tr><td>${esc(c.when.slice(0, 16).replace('T', ' '))}</td><td>${esc(c.caller)}</td><td>${c.durationS}</td><td>${c.status}</td></tr>`
        )
        .join('')}</tbody></table>`
    : '<p>No calls this month.</p>';
  const rent = r.renter
    ? `<p>Monthly fee for ${esc(r.renter.name)}: <strong>${money(r.renter.monthlyFeeCents)}</strong>${r.renter.valueToFeeRatio !== null ? `. Estimated job value is about ${r.renter.valueToFeeRatio} times the fee (estimate).` : '.'}</p>`
    : '<p>No renter yet. This report shows what the site could send a local provider.</p>';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(r.siteName)} proof report ${esc(r.periodLabel)}</title><style>
body{font:16px/1.5 system-ui,sans-serif;margin:0;color:#1b1b1b;background:#fff}main{max-width:760px;margin:0 auto;padding:24px 16px}
h1{font-size:1.5rem;margin:0}h2{font-size:1.1rem;margin:28px 0 8px}.sub{color:#555;margin:4px 0 16px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}.tile{border:1px solid #ddd;border-radius:8px;padding:12px}
.tile b{display:block;font-size:1.6rem}.est{background:#fff8ec;border:1px solid #e6c98b;border-radius:8px;padding:12px}
table{width:100%;border-collapse:collapse;font-size:.95rem}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #eee}
.badge{display:inline-block;background:#eee;border-radius:4px;padding:1px 8px;font-size:.8rem}.notes{color:#555;font-size:.9rem}
@media print{main{padding:0}}</style></head><body><main>
<h1>${esc(r.siteName)}</h1><p class="sub">Proof report for ${esc(r.periodLabel)} ${r.sample ? '<span class="badge">Sample data</span>' : ''}</p>
<div class="tiles"><div class="tile"><b>${r.calls.total}</b>calls</div><div class="tile"><b>${r.calls.answered}</b>answered</div><div class="tile"><b>${r.calls.missed}</b>missed</div><div class="tile"><b>${r.formLeads}</b>form requests</div></div>
<h2>Estimated value (estimate)</h2><div class="est"><strong>About ${money(r.estimate.valueCents)}</strong> in job value, from about ${r.estimate.expectedJobs} jobs. <br><small>${esc(r.estimate.basis)}. This is an estimate, not money earned.</small></div>
<h2>Rent</h2>${rent}
<h2>Where the site ranks</h2>${kw}
<h2>Every call</h2>${calls}
<h2>Notes</h2><ul class="notes">${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
</main></body></html>`;
}
