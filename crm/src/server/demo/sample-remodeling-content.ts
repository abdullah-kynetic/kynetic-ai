/**
 * Static content for the sample remodeler demo screens D08, D12 and D13 (T-S4-B1). It is plain data
 * so the pages stay thin and tests can read it. Nothing here is a price, a result or a real business.
 */

export type AuditField = {
  key: string;
  label: string;
  hint: string;
  /** Sample value shown on the screen, labelled as sample. */
  sample: number;
  suffix?: string;
  step?: string;
};

/** The eight audit inputs, in the order the call asks for them. */
export const AUDIT_FIELDS: readonly AuditField[] = [
  {
    key: 'newLeads',
    label: 'New inbound leads per month',
    hint: 'Web forms, calls and referrals that ask for a quote or a consult.',
    sample: 40
  },
  {
    key: 'leadToJobRate',
    label: 'Lead to job rate',
    hint: 'Out of every 100 new leads, how many become a job.',
    sample: 12,
    suffix: '%'
  },
  {
    key: 'missedCalls',
    label: 'Missed inbound calls per month',
    hint: 'Calls nobody picked up, including voicemails.',
    sample: 18
  },
  {
    key: 'quotesSent',
    label: 'Quotes sent per month',
    hint: 'Written proposals sent, not verbal numbers.',
    sample: 14
  },
  {
    key: 'quoteCloseRate',
    label: 'Quote to job close rate',
    hint: 'Out of every 100 quotes, how many are signed.',
    sample: 30,
    suffix: '%'
  },
  {
    key: 'pastContacts',
    label: 'Past leads and customers you can contact',
    hint: 'People you have a phone number or email for and may lawfully contact.',
    sample: 800
  },
  {
    key: 'avgJobRevenue',
    label: 'Average job revenue',
    hint: 'What a typical signed job brings in.',
    sample: 25000,
    step: '500'
  },
  {
    key: 'locations',
    label: 'Number of locations',
    hint: 'Offices or branches that take their own leads.',
    sample: 1
  }
];

export const AUDIT_BOARD_NAME = 'Remodeler X';

export type AuditGap = { id: string; seen: string; system: string };

/** The seven outside-in findings from the redacted public audit. Nothing here can identify the business. */
export const AUDIT_GAPS: readonly AuditGap[] = [
  {
    id: 'G1',
    seen: 'The site never says how fast they reply. A form sent after hours or on a Sunday has no next step.',
    system: 'Speed to lead'
  },
  {
    id: 'G2',
    seen: 'Calling is the main way in, and there is no way to text. When the crew is on a job site, calls can go unanswered.',
    system: 'Missed call text back'
  },
  {
    id: 'G3',
    seen: 'Two invented sample reviews mention a bid that took three weeks to arrive and a voicemail nobody returned. Made-up wording for the demo, not a measured fact.',
    system: 'Quote follow-up'
  },
  {
    id: 'G4',
    seen: 'Years of past leads and customers, and no newsletter, past customer offer or referral path.',
    system: 'Reactivation'
  },
  {
    id: 'G5',
    seen: 'About 60 sample Google reviews, most of them over two years old, and an owner reply on only a few. Invented numbers for the demo.',
    system: 'Review requests'
  },
  {
    id: 'G6',
    seen: 'Booking an estimate takes a phone call.',
    system: 'Speed to lead (booking step)'
  },
  {
    id: 'G7',
    seen: 'Website copy is thin and dated.',
    system: 'Not Phase 1 (a later offer)'
  }
];

export const AUDIT_UNKNOWNS =
  'From the outside we cannot know how many leads they get, how fast they really reply, how many quotes they send or close, how many past contacts they have, or their average job size. Those are the eight audit numbers.';

export type OverviewSystem = {
  key: string;
  name: string;
  does: string;
  href: string;
  demo: string;
};

/** The five Phase 1 systems, as what each one does and where to see it. No outcomes are claimed. */
export const SYSTEMS_OVERVIEW: readonly OverviewSystem[] = [
  {
    key: 'speed_to_lead',
    name: 'Speed to lead',
    does: 'A new web lead gets a reply drafted in the first minute, with a free consult offered.',
    href: '/dashboard/demo/lead',
    demo: 'New web lead'
  },
  {
    key: 'missed_call_textback',
    name: 'Missed call text back',
    does: 'Every missed call gets a short text drafted so the caller hears back.',
    href: '/dashboard/messages',
    demo: 'Messages'
  },
  {
    key: 'quote_followup',
    name: 'Quote follow-up',
    does: 'Every quote gets five follow-up steps on a schedule, and stops when the customer replies.',
    href: '/dashboard/demo/followups',
    demo: 'Quote follow-up'
  },
  {
    key: 'reactivation',
    name: 'Reactivation',
    does: 'Past customers and leads with consent are previewed for one friendly message. Launch stays off in the demo.',
    href: '/dashboard/demo/reactivation',
    demo: 'Reactivation'
  },
  {
    key: 'review_requests',
    name: 'Review requests',
    does: 'Every finished job queues a review request for that customer, with no filtering by rating.',
    href: '/dashboard/reviews',
    demo: 'Reviews'
  }
];
