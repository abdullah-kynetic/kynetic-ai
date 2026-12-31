// Demo generator constants. The wording here is fixed by Abdullah's decisions (Dec 24-25, 2026):
// one brand line, one call to action, no named assistant anywhere, and one estimate disclaimer.

export const BRAND_LINE = 'Kynetic Remodel, by Kynetic AI';
export const CTA_LABEL = 'See your free custom project';
export const DEMO_BANNER = 'Sample data. Demo only. Sending is off.';
export const ESTIMATE_DISCLAIMER =
  'Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary.';
export const ESTIMATE_NOT_CONFIRMED = 'Dollar estimate: not confirmed';
export const ENDED_MESSAGE = 'This demo has ended';
export const SAMPLE_IMAGE_LABEL = 'Sample image';
export const KYNETIC_FALLBACK_COLORS = { primary: '#d9662a', dark: '#281f1c' } as const;

export const DEMO_TTL_DAYS = 30;
export const BATCH_SIZE = 5;
export const MAX_BUILD_ATTEMPTS = 3;
/** Retry delay when a usage limit is hit and no reset time is known. */
export const LIMIT_RETRY_MINUTES = 30;

export const DEMO_STATUSES = [
  'draft',
  'queued',
  'checking_brand',
  'needs_brand_review',
  'building',
  'ready',
  'failed',
  'expired',
  'archived'
] as const;
export type DemoStatus = (typeof DEMO_STATUSES)[number];

export const JOB_STATUSES = ['queued', 'running', 'waiting_for_reset', 'done', 'failed'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const PROBLEM_IDS = [
  'P1',
  'P2',
  'P3',
  'P4',
  'P5',
  'P6',
  'P7',
  'P8',
  'P9',
  'P10',
  'P11',
  'P12',
  'P13',
  'P14'
] as const;
export type ProblemId = (typeof PROBLEM_IDS)[number];

/** The system names, exactly as written in the offer. */
export const SYSTEM_NAMES = {
  speed_to_lead: 'Speed to Lead',
  estimate_followup: 'Estimate Follow-Up',
  reactivation: 'Past Customer Reactivation',
  review_requests: 'Review Requests',
  referral_requests: 'Referral Requests',
  estimate_request: 'Estimate Request Page',
  room_preview: 'Room Remodel Preview Site',
  ad_teardown: 'Competitor Ad Teardown + Custom Ads',
  managed_team: 'Managed AI Team overview',
  morning_dashboard: 'Morning Dashboard',
  full_seo: 'Full SEO'
} as const;
export type SystemKey = keyof typeof SYSTEM_NAMES;

/** What one demo shows for one problem (problem-signal-map section 4). */
export type ModuleKind =
  | 'speed_to_lead'
  | 'missed_call'
  | 'estimate_followup'
  | 'reactivation'
  | 'review_requests'
  | 'review_replies'
  | 'estimate_request'
  | 'room_preview'
  | 'ad_teardown'
  | 'profile_mock'
  | 'referral_requests'
  | 'estimate_reminders'
  | 'managed_team';

export type ProblemInfo = {
  id: ProblemId;
  name: string;
  module: ModuleKind;
  system: SystemKey;
  /** Shown on the share page above the fix. */
  moduleTitle: string;
  addOn?: boolean;
};

export const PROBLEMS: Record<ProblemId, ProblemInfo> = {
  P1: {
    id: 'P1',
    name: 'Slow speed to lead',
    module: 'speed_to_lead',
    system: 'speed_to_lead',
    moduleTitle: 'Every new request gets an instant reply'
  },
  P2: {
    id: 'P2',
    name: 'Missed calls',
    module: 'missed_call',
    system: 'speed_to_lead',
    moduleTitle: 'Every missed call gets a text back'
  },
  P3: {
    id: 'P3',
    name: 'Estimates with no follow-up',
    module: 'estimate_followup',
    system: 'estimate_followup',
    moduleTitle: 'No estimate goes quiet'
  },
  P4: {
    id: 'P4',
    name: 'Past customers never contacted',
    module: 'reactivation',
    system: 'reactivation',
    moduleTitle: 'Past customers hear from you again'
  },
  P5: {
    id: 'P5',
    name: 'Few or stale reviews',
    module: 'review_requests',
    system: 'review_requests',
    moduleTitle: 'Every finished job asks for a review'
  },
  P6: {
    id: 'P6',
    name: 'Unanswered reviews',
    module: 'review_replies',
    system: 'review_requests',
    moduleTitle: 'Reply drafts for your recent reviews'
  },
  P7: {
    id: 'P7',
    name: 'No estimate request path',
    module: 'estimate_request',
    system: 'estimate_request',
    moduleTitle: 'A simple way to ask for an estimate'
  },
  P8: {
    id: 'P8',
    name: 'Weak or slow website',
    module: 'room_preview',
    system: 'room_preview',
    moduleTitle: 'Room remodel preview site'
  },
  P9: {
    id: 'P9',
    name: 'No ads while competitors run them',
    module: 'ad_teardown',
    system: 'ad_teardown',
    moduleTitle: 'Competitor ads and three custom ads'
  },
  P10: {
    id: 'P10',
    name: 'Weak Google profile',
    module: 'profile_mock',
    system: 'full_seo',
    moduleTitle: 'Your profile, before and after',
    addOn: true
  },
  P11: {
    id: 'P11',
    name: 'No referral ask',
    module: 'referral_requests',
    system: 'referral_requests',
    moduleTitle: 'A referral ask after every happy job'
  },
  P12: {
    id: 'P12',
    name: 'Estimate no-shows',
    module: 'estimate_reminders',
    system: 'estimate_followup',
    moduleTitle: 'Estimate visit reminders'
  },
  P13: {
    id: 'P13',
    name: 'Weak local search and AI visibility',
    module: 'profile_mock',
    system: 'full_seo',
    moduleTitle: 'Where you show up, and what would help',
    addOn: true
  },
  P14: {
    id: 'P14',
    name: 'Stretched office',
    module: 'managed_team',
    system: 'managed_team',
    moduleTitle: 'A small AI team for the office'
  }
};

export const EXCLUDED_STATES = ['FL', 'OK'] as const;
export const EXCLUDED_NAME_PATTERNS = [/\bam-?1\s+roofing\b/i];
