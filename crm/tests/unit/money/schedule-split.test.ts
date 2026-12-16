import { describe, expect, it } from 'vitest';
import { splitByPercent } from '@/server/invoices/schedules';

describe('SPEC-3-06 schedule split', () => {
  it('SPEC-3-06-A1: percent split sums exactly and the remainder goes to the last milestone', () => {
    const parts = splitByPercent(100001, [33.33, 33.33, 33.34]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100001);
    expect(parts[0]).toBe(33330);
    expect(parts[1]).toBe(33330);
    expect(parts[2]).toBe(100001 - 33330 - 33330);
  });

  it('SPEC-3-06-A1: a typical deposit and milestones add up with no cent lost', () => {
    for (const total of [1, 3, 99, 123457, 8_765_432]) {
      const parts = splitByPercent(total, [30, 40, 30]);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
    }
  });

  it('SPEC-3-06-A1: percents that do not make 100 are refused', () => {
    expect(() => splitByPercent(1000, [50, 40])).toThrow();
    expect(() => splitByPercent(1000, [0, 100])).toThrow();
  });
});
