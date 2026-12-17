// SPEC-7-05 section 10: the words the Domains screen shows for each state and error code. Pure, so the
// screen, the server actions and the unit test share one copy.

export type HostStatus =
  | 'pending_dns'
  | 'dns_verified'
  | 'cert_pending'
  | 'active'
  | 'cert_failed'
  | 'dns_lost';

export type DnsRecordView = { type: 'CNAME' | 'A' | 'AAAA' | 'TXT'; name: string; value: string };

export type HostView = {
  id: string;
  hostname: string;
  status: HostStatus;
  lastErrorCode: string | null;
  isCanonical: boolean;
  redirectToCanonical: boolean;
  records: DnsRecordView[];
};

export const BADGE: Record<
  HostStatus,
  { label: string; tone: 'alert' | 'attention' | 'gain' | 'neutral' }
> = {
  pending_dns: { label: 'Waiting for DNS', tone: 'attention' },
  dns_verified: { label: 'Getting your security certificate', tone: 'neutral' },
  cert_pending: { label: 'Getting your security certificate', tone: 'neutral' },
  active: { label: 'Live', tone: 'gain' },
  cert_failed: { label: 'Needs attention', tone: 'alert' },
  dns_lost: { label: 'DNS changed', tone: 'alert' }
};

const UNREACHABLE = 'We could not reach your domain over HTTPS.';

/** The reason under a badge, in plain words. Unknown codes show nothing rather than a raw code. */
export const ERROR_TEXT: Record<string, string> = {
  DNS_NOT_FOUND: 'We cannot see your records yet.',
  TXT_MISMATCH: 'The ownership record is wrong. Check the TXT value.',
  DNS_WRONG_TARGET: 'Your domain points somewhere else. Check the pointing record.',
  PRIVATE_ADDRESS: 'Your domain points to a private address. Check the pointing record.',
  DNS_TIMEOUT: 'Checking. The DNS lookup did not answer, so we will try again.',
  DNS_ERROR: 'Checking. The DNS lookup did not answer, so we will try again.',
  CAA_BLOCKED: 'Your domain has a CAA record that blocks our certificate provider.',
  TLS_HANDSHAKE_FAILED: UNREACHABLE,
  TLS_WRONG_CERT: UNREACHABLE,
  TLS_EXPIRED: UNREACHABLE,
  ACME_RATE_LIMITED: 'Certificate limit reached, we will retry tomorrow.'
};

export const COPY = {
  empty: 'Use your own web address for your booking page. Add a name like book.yourshop.com.',
  waiting: 'We check every 5 minutes. DNS changes can take up to a few hours.',
  certificate: 'This usually takes under 2 minutes.',
  dnsLost: (portal: string) =>
    `Your records no longer point here. Your page is still reachable at ${portal} until you fix them.`,
  inUse: 'This domain is already connected to another account. Contact us if it is yours.',
  invalid:
    'Enter a name like book.yourshop.com. Names ending in kyneticai.com, and shared endings like co.uk, cannot be used.',
  limit: 'You can connect up to 3 domains. Remove one first.',
  notLive: 'This domain is not live yet.',
  isPrimary: 'This is your primary domain, so it cannot redirect to itself.',
  noPrimary: 'Make one of your live domains primary first.',
  error: 'Something went wrong. Nothing was changed.',
  flagOff: 'Custom domains are not available yet.',
  moduleOff: 'Not part of your plan.',
  staffOnly: 'Kynetic adds and changes domains for you. Contact us to add one.',
  noPermission: 'Ask Kynetic to make this change.',
  removed: 'Removed. Delete the DNS records for this name at your domain provider too.',
  confirmRemove: 'Type the domain name to remove it.',
  tryAgain: (minutes: number) => `Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`
} as const;

/** Rate-limit wait in whole minutes, at least 1. */
export const minutesFrom = (seconds: number) => Math.max(1, Math.ceil(seconds / 60));
