import { describe, expect, it } from 'vitest';
import {
  COST_COPY,
  COST_STATES,
  HEALTH_LABEL,
  PLATFORM_COPY,
  PLATFORM_STATES,
  platformCopy,
  staleSince
} from '@/server/platform/copy';

describe('platform admin copy (SPEC-7-08 section 10)', () => {
  it('SPEC-7-08-A16 every screen state has copy and a missing key fails', () => {
    for (const state of PLATFORM_STATES) expect(PLATFORM_COPY[state]?.trim()).toBeTruthy();
    for (const state of COST_STATES) expect(COST_COPY[state]?.trim()).toBeTruthy();
    expect(Object.keys(PLATFORM_COPY).sort()).toEqual([...PLATFORM_STATES].sort());
    expect(Object.keys(COST_COPY).sort()).toEqual([...COST_STATES].sort());
    for (const tone of ['green', 'amber', 'red', 'unknown'] as const)
      expect(HEALTH_LABEL[tone]).toBeTruthy();
    expect(PLATFORM_COPY.partial).toBe('unknown');
    expect(platformCopy('deleteDialog', { time: '2026-12-17 02:05 UTC' })).toBe(
      'This cannot be undone. A backup was taken at 2026-12-17 02:05 UTC.'
    );
    expect(staleSince('2026-12-15T03:15:00Z')).toBe('stale since 2026-12-15');
    expect(staleSince(null)).toBe('stale');
  });
});
