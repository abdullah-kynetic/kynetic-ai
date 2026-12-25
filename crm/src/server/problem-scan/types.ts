import type { FindingStrength, ProblemId, Strength } from './catalog';

/** One piece of evidence: where it was read and when. Every collector stores these (spec section 6). */
export type Evidence = { url: string; date: string; note: string };

export type CollectorName =
  | 'site'
  | 'booking'
  | 'pagespeed'
  | 'reviews'
  | 'ads'
  | 'gbp'
  | 'jobs'
  | 'search'
  | 'size'
  | 'sitehealth'
  | 'tech'
  | 'unlighthouse';

/** Uniform collector output. `unknown` means the check could not run and is never treated as "no". */
export type CollectorResult<D = Record<string, unknown>> = {
  collector: CollectorName;
  status: 'ok' | 'unknown' | 'error';
  checkedAt: string;
  data: D;
  evidence: Evidence[];
  note: string;
};

export type Signals = Partial<Record<CollectorName, CollectorResult<object>>>;

export type PhoneLine = 'mobile' | 'landline' | 'voip' | 'unknown' | '';

/** Scan input: a lead row or a manual entry. */
export type ScanInput = {
  name: string;
  website: string;
  metro: string;
  rating: number | null;
  reviewCount: number | null;
  phoneLineType: PhoneLine;
  city?: string;
  state?: string;
  address?: string;
  category?: string;
  /** Owner-supplied or earlier-run public numbers. All optional. */
  registeredYear?: number | null;
  linkedinStaff?: number | null;
  locations?: number | null;
  permits?: number | null;
  competitors?: { name: string; reviewCount: number; rating?: number | null }[];
  /** Review rows already collected (date, rating, text, ownerReply). Never fetched from Google here. */
  reviews?: SuppliedReview[];
  /** Public Google Business Profile fields already collected. */
  gbp?: {
    photos?: number;
    postsLast90d?: number;
    hours?: boolean;
    categories?: string[];
    services?: string[];
  };
  /** Meta Ad Library numbers checked by hand. The Treg collector is stubbed (see ads.ts). */
  ads?: {
    selfActiveAds: number;
    competitors: { name: string; activeAds: number; longestRunningDays?: number }[];
  };
};

export type SuppliedReview = {
  date?: string;
  rating?: number;
  text?: string;
  ownerReply?: boolean;
};

export type Finding = {
  found: 'yes' | 'no' | 'unknown';
  severity: 0 | 1 | 2 | 3;
  strength: FindingStrength;
  evidence: Evidence[];
  reason: string;
};
export type Findings = Record<ProblemId, Finding>;

export type { FindingStrength, ProblemId, Strength };
