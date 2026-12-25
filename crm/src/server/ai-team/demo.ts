/**
 * Managed AI Team client view: fake demo data and the figures built from it.
 * Every number here is invented for the demo. Nothing is read from a live client.
 */

export const FOUNDER_REV_SHARE_PERCENT = 25;

export type AiEmployee = {
  key: string;
  name: string;
  role: string;
  status: "working" | "paused";
  actionsThisWeek: number;
  /** ISO date (YYYY-MM-DD). */
  lastUpgraded: string;
};

export type OptimizationEntry = {
  weekOf: string;
  employee: string;
  change: string;
  result: string;
};

export type Outcomes = {
  fastResponsePercent: number;
  missedCallsSaved: number;
  staleQuotesReengaged: number;
  recoveredRevenueCents: number;
};

export type AiTeamView = {
  businessName: string;
  periodLabel: string;
  employees: AiEmployee[];
  outcomes: Outcomes;
  revShareCents: number;
  log: OptimizationEntry[];
};

export const DEMO_BUSINESS = "Demo Remodeling Co. (fake data)";

export const DEMO_EMPLOYEES: readonly AiEmployee[] = [
  {
    key: "speed_to_lead",
    name: "Speed to Lead",
    role: "Answers every new lead within a minute, day or night",
    status: "working",
    actionsThisWeek: 41,
    lastUpgraded: "2026-12-18",
  },
  {
    key: "missed_call_text_back",
    name: "Missed Call Text Back",
    role: "Texts back anyone whose call went unanswered",
    status: "working",
    actionsThisWeek: 17,
    lastUpgraded: "2026-12-11",
  },
  {
    key: "quote_follow_up",
    name: "Quote Follow-up",
    role: "Nudges open quotes and estimate reminders until a decision",
    status: "working",
    actionsThisWeek: 23,
    lastUpgraded: "2026-12-20",
  },
  {
    key: "reactivation",
    name: "Reactivation",
    role: "Wakes up past customers and cold leads who consented to contact",
    status: "working",
    actionsThisWeek: 12,
    lastUpgraded: "2026-12-04",
  },
  {
    key: "review_requests",
    name: "Review Requests",
    role: "Asks every finished customer for a review",
    status: "working",
    actionsThisWeek: 9,
    lastUpgraded: "2026-11-27",
  },
  {
    key: "referral_requests",
    name: "Referral Requests",
    role: "Asks happy customers who they would send our way",
    status: "paused",
    actionsThisWeek: 0,
    lastUpgraded: "2026-11-13",
  },
];

export const DEMO_LOG: readonly OptimizationEntry[] = [
  {
    weekOf: "2026-12-21",
    employee: "Quote Follow-up",
    change:
      "Moved the second nudge from day 4 to day 3 and shortened it to two lines.",
    result:
      "Replies to the second nudge went from 11% to 16% in the first four days.",
  },
  {
    weekOf: "2026-12-14",
    employee: "Speed to Lead",
    change:
      "Added the kitchen-or-bath question to the first text so the lead is sorted on arrival.",
    result: "Booked-estimate rate on new leads rose from 22% to 27%.",
  },
  {
    weekOf: "2026-12-07",
    employee: "Missed Call Text Back",
    change:
      "Held the text for 20 seconds so a quick call-back does not trigger it.",
    result: "Duplicate texts to people already called back dropped to zero.",
  },
  {
    weekOf: "2026-11-30",
    employee: "Reactivation",
    change: "Switched the opener to mention the last project type on file.",
    result: "4 past customers replied, up from 1 the week before.",
  },
];

export const DEMO_OUTCOMES: Outcomes = {
  fastResponsePercent: 96,
  missedCallsSaved: 28,
  staleQuotesReengaged: 14,
  recoveredRevenueCents: 18_600_00,
};

/** Whole cents, rounded half up. The founder rev-share is a share of recovered revenue only. */
export function revShareCents(
  recoveredRevenueCents: number,
  percent = FOUNDER_REV_SHARE_PERCENT,
): number {
  if (!Number.isFinite(recoveredRevenueCents) || recoveredRevenueCents <= 0)
    return 0;
  return Math.round((recoveredRevenueCents * percent) / 100);
}

export function totalActions(employees: readonly AiEmployee[]): number {
  return employees.reduce(
    (sum, e) => sum + (e.status === "working" ? e.actionsThisWeek : 0),
    0,
  );
}

/** Newest week first, whatever order the rows arrive in. */
export function sortLog(
  log: readonly OptimizationEntry[],
): OptimizationEntry[] {
  return [...log].sort((a, b) => b.weekOf.localeCompare(a.weekOf));
}

export function buildDemoView(): AiTeamView {
  return {
    businessName: DEMO_BUSINESS,
    periodLabel: "Last 30 days (demo)",
    employees: DEMO_EMPLOYEES.map((e) => ({ ...e })),
    outcomes: { ...DEMO_OUTCOMES },
    revShareCents: revShareCents(DEMO_OUTCOMES.recoveredRevenueCents),
    log: sortLog(DEMO_LOG),
  };
}
