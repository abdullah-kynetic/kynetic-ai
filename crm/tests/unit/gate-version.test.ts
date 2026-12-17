import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GATE_RULES, GATE_RULES_VERSION } from '@/server/outbound/types';

// SPEC-4-S1-01-A8. Changing the rule list without a version bump fails here.
describe('gate rules version', () => {
  it('SPEC-4-S1-01-A8: pins the rule list to the version string', () => {
    const hash = createHash('sha256').update(GATE_RULES.join(',')).digest('hex').slice(0, 16);
    expect({ version: GATE_RULES_VERSION, hash }).toEqual({
      version: '2026-12-16.1',
      hash: 'a295ff0c00071e54'
    });
  });
});
