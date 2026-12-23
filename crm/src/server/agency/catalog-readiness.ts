// SPEC-PR-03. For each Phase 1 catalog system: does the portal already have a module for it, or is it a
// catalog line only. No price lives here. Pure, so the pricing screen can import it.
export type Readiness = {
  status: 'existing' | 'catalog_only';
  /** Module keys (src/server/modules/keys.ts) that deliver it. Empty when catalog only, or when the system has no module key of its own (estimate_reminders). */
  modules: string[];
  note: string;
};

export const CATALOG_READINESS: Record<string, Readiness> = {
  speed_to_lead: {
    status: 'existing',
    modules: ['alex_core', 'missed_call_textback'],
    note: 'Speed to lead with missed-call text-back bundled'
  },
  quote_follow_up: {
    status: 'existing',
    modules: ['quote_followup'],
    note: 'Quote follow-up module'
  },
  reactivation: {
    status: 'existing',
    modules: ['reactivation'],
    note: 'Reactivation module, needs documented consent'
  },
  review_requests: {
    status: 'existing',
    modules: ['surveys'],
    note: 'After-job survey with the review link'
  },
  full_seo: {
    status: 'existing',
    modules: ['seo'],
    note: 'Full SEO module: checklist, rank and listing checks, monthly report (flag off)'
  },
  ai_receptionist: {
    status: 'existing',
    modules: ['ai_receptionist'],
    note: 'AI receptionist module: inbound calls only, stub voice provider (flag off)'
  },
  estimate_reminders: {
    status: 'existing',
    modules: [],
    note: 'Estimate reminders ride on booking; no module key of its own, a per-client setting turns it on (flag off)'
  },
  referral_requests: {
    status: 'existing',
    modules: ['referral_requests'],
    note: 'Referral requests module: happy past clients with documented consent (flag off)'
  },
  quote_calculator: {
    status: 'existing',
    modules: ['quote_calculator'],
    note: 'Quote calculator module: embeddable estimate page (flag off)'
  }
};

export function readinessFor(key: string): Readiness | null {
  return Object.hasOwn(CATALOG_READINESS, key) ? CATALOG_READINESS[key]! : null;
}

export const readinessLabel = (r: Readiness | null) =>
  r === null ? 'Not mapped yet' : r.status === 'existing' ? 'Ready: module exists' : 'Catalog only';
