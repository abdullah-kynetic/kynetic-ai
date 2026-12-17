import { describe, expect, it } from 'vitest';
import { BACKUP_MAX_AGE_HOURS, platformHealth, type HealthInput } from '@/server/platform/health';

const now = new Date('2026-12-17T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
const healthy: HealthInput = {
  spend: { costCents: 1000, capCents: 10_000 },
  llm: { costCents: 10, capCents: 500 },
  failedJobs24h: 0,
  lastGoodBackupAt: hoursAgo(3),
  hostsProblem: 0,
  now
};
const tone = (over: Partial<HealthInput>) => platformHealth({ ...healthy, ...over }).tone;

describe('platform health dot (SPEC-7-08 section 10)', () => {
  it('SPEC-7-08-A2 each rule gives its color, with the 80% and 26 hour boundaries', () => {
    expect(tone({})).toBe('green');
    // Spend: under 80% green, exactly 80% amber, at the cap red, no cap green.
    expect(tone({ spend: { costCents: 7999, capCents: 10_000 } })).toBe('green');
    expect(tone({ spend: { costCents: 8000, capCents: 10_000 } })).toBe('amber');
    expect(tone({ spend: { costCents: 9999, capCents: 10_000 } })).toBe('amber');
    expect(tone({ spend: { costCents: 10_000, capCents: 10_000 } })).toBe('red');
    expect(tone({ spend: { costCents: 99_999, capCents: null } })).toBe('green');
    expect(tone({ spend: { costCents: 0, capCents: 0 } })).toBe('red');
    // AI spend: 80% of its cap is amber, never red on its own.
    expect(tone({ llm: { costCents: 399, capCents: 500 } })).toBe('green');
    expect(tone({ llm: { costCents: 400, capCents: 500 } })).toBe('amber');
    expect(tone({ llm: { costCents: 900, capCents: 500 } })).toBe('amber');
    // Failed jobs in 24 hours are red.
    expect(tone({ failedJobs24h: 1 })).toBe('red');
    // Backup: exactly 26 hours is fine, a minute older is red, none at all is red.
    expect(tone({ lastGoodBackupAt: hoursAgo(BACKUP_MAX_AGE_HOURS) })).toBe('green');
    expect(tone({ lastGoodBackupAt: hoursAgo(BACKUP_MAX_AGE_HOURS + 1 / 60) })).toBe('red');
    expect(tone({ lastGoodBackupAt: 'none' })).toBe('red');
    // A custom domain with DNS lost or a failed certificate is amber.
    expect(tone({ hostsProblem: 1 })).toBe('amber');
    // Red wins over amber, amber over unknown.
    expect(tone({ hostsProblem: 1, failedJobs24h: 2 })).toBe('red');
    expect(tone({ hostsProblem: 1, spend: null })).toBe('amber');
    expect(platformHealth({ ...healthy, failedJobs24h: 2 }).reasons[0]).toBe(
      '2 failed jobs in the last 24 hours.'
    );
  });

  it('SPEC-7-08-A3 a missing source gives unknown, never green', () => {
    for (const key of [
      'spend',
      'llm',
      'failedJobs24h',
      'lastGoodBackupAt',
      'hostsProblem'
    ] as const)
      expect(tone({ [key]: null })).toBe('unknown');
  });
});
