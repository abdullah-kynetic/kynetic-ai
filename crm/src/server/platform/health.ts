// SPEC-7-08 section 10: the health dot on each client card. Pure, so every boundary is unit-tested
// (SPEC-7-08 A2). `null` means the source could not be read: it is never treated as zero (A3).

export type HealthTone = 'green' | 'amber' | 'red' | 'unknown';

export type HealthInput = {
  /** Month-to-date provider cost and the client's spend cap, in cents. Cap null means no cap. */
  spend: { costCents: number; capCents: number | null } | null;
  /** Month-to-date AI cost and the AI cap, in cents. Cap null means the platform default applies. */
  llm: { costCents: number; capCents: number | null } | null;
  /** Jobs for this client that failed in the last 24 hours. */
  failedJobs24h: number | null;
  /** Finish time of the last good nightly or manual backup; `'none'` when there has never been one. */
  lastGoodBackupAt: Date | 'none' | null;
  /** Hosts in cert_failed or dns_lost. */
  hostsProblem: number | null;
  now: Date;
};

export type Health = { tone: HealthTone; reasons: string[] };

/** A backup older than this is red. Exactly 26 hours is still fine. */
export const BACKUP_MAX_AGE_HOURS = 26;
/** Usage at or above this share of a cap is amber, matching the usage page's "At 80% or more". */
export const CAP_WATCH_PERCENT = 80;

const HOUR_MS = 3_600_000;

function atOrAbovePercent(cost: number, cap: number, percent: number): boolean {
  return cap === 0 || cost * 100 >= cap * percent;
}

export function platformHealth(input: HealthInput): Health {
  const red: string[] = [];
  const amber: string[] = [];
  let unknown = false;

  if (input.spend == null) unknown = true;
  else if (input.spend.capCents != null && input.spend.costCents >= input.spend.capCents)
    red.push('Spend cap reached, so outbound is paused.');
  else if (
    input.spend.capCents != null &&
    atOrAbovePercent(input.spend.costCents, input.spend.capCents, CAP_WATCH_PERCENT)
  )
    amber.push('Spend is at 80% or more of the cap.');

  if (input.llm == null) unknown = true;
  else if (
    input.llm.capCents != null &&
    atOrAbovePercent(input.llm.costCents, input.llm.capCents, CAP_WATCH_PERCENT)
  )
    amber.push('AI spend is at 80% or more of the cap.');

  if (input.failedJobs24h == null) unknown = true;
  else if (input.failedJobs24h > 0)
    red.push(
      `${input.failedJobs24h} failed ${input.failedJobs24h === 1 ? 'job' : 'jobs'} in the last 24 hours.`
    );

  if (input.lastGoodBackupAt == null) unknown = true;
  else if (input.lastGoodBackupAt === 'none') red.push('No good backup yet.');
  else if (input.now.getTime() - input.lastGoodBackupAt.getTime() > BACKUP_MAX_AGE_HOURS * HOUR_MS)
    red.push(`Last good backup is older than ${BACKUP_MAX_AGE_HOURS} hours.`);

  if (input.hostsProblem == null) unknown = true;
  else if (input.hostsProblem > 0) amber.push('A custom domain lost its DNS or certificate.');

  if (red.length) return { tone: 'red', reasons: red };
  if (amber.length) return { tone: 'amber', reasons: amber };
  if (unknown) return { tone: 'unknown', reasons: ['Some data could not be loaded.'] };
  return { tone: 'green', reasons: [] };
}
