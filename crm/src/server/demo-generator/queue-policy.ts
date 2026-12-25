import { LIMIT_RETRY_MINUTES, MAX_BUILD_ATTEMPTS } from './constants';

// Pure rules for the build queue, kept apart from the database so they can be tested directly.

export const STALE_HEARTBEAT_MINUTES = 15;
const minutes = (n: number) => n * 60_000;

export type FailureOutcome =
  | { status: 'queued'; nextAttemptAt: Date }
  | { status: 'failed'; nextAttemptAt: null };

/** After a build failure: retry up to 3 attempts in all, then fail. `attempts` counts the one that just failed. */
export function failureOutcome(attempts: number, now: Date = new Date()): FailureOutcome {
  if (attempts >= MAX_BUILD_ATTEMPTS) return { status: 'failed', nextAttemptAt: null };
  return { status: 'queued', nextAttemptAt: new Date(now.getTime() + minutes(5 * attempts)) };
}

/**
 * A usage limit is not a failed attempt. The job waits for the reset time when it is known and in the
 * future (plus one minute), otherwise 30 minutes. It never switches to an API key.
 */
export function limitOutcome(
  resetAt: string | null,
  now: Date = new Date()
): { status: 'waiting_for_reset'; nextAttemptAt: Date } {
  const reset = resetAt ? new Date(resetAt) : null;
  if (reset && !Number.isNaN(reset.getTime()) && reset.getTime() > now.getTime())
    return { status: 'waiting_for_reset', nextAttemptAt: new Date(reset.getTime() + minutes(1)) };
  return {
    status: 'waiting_for_reset',
    nextAttemptAt: new Date(now.getTime() + minutes(LIMIT_RETRY_MINUTES))
  };
}

export function isStaleRunning(
  heartbeatAt: string | Date | null,
  startedAt: string | Date | null,
  now: Date = new Date()
): boolean {
  const last = heartbeatAt ?? startedAt;
  if (!last) return true;
  return now.getTime() - new Date(last).getTime() > minutes(STALE_HEARTBEAT_MINUTES);
}
