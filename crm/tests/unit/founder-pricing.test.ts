import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyFounderPercent } from '@/server/agency/founder';

describe('SPEC-PR-02 founder pricing', () => {
  it('SPEC-PR-02-A7 discount math rounds to whole cents', () => {
    expect(applyFounderPercent(200000, 30)).toBe(140000);
    expect(applyFounderPercent(33333, 30)).toBe(23333);
    expect(applyFounderPercent(12345, 0)).toBe(12345);
    expect(applyFounderPercent(12345, 100)).toBe(0);
  });

  it('SPEC-PR-02-A8 holds no percentage or slot constant in the service', () => {
    const code = readFileSync(join(__dirname, '../../src/server/agency/founder.ts'), 'utf8')
      .split('\n')
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n');
    expect(code).not.toMatch(/\b(?:founderPercent|founderSlots|percent|slots)\s*[:=]\s*[1-9]\d*/i);
    expect(code).not.toMatch(/\b(?:30|0\.3|0\.7)\b/);
  });
});
