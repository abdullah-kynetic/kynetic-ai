import { describe, expect, it } from 'vitest';
import { canPauseSystem } from '@/server/admin/client-phases';

describe('S1-18 client phase rules', () => {
  it('SPEC-PH-01-A9 only an admin may pause a Phase 1 system; admin and VA may pause Phase 2 and 3', () => {
    expect(canPauseSystem('admin', 1)).toBe(true);
    expect(canPauseSystem('va', 1)).toBe(false);
    for (const p of [2, 3] as const) {
      expect(canPauseSystem('admin', p)).toBe(true);
      expect(canPauseSystem('va', p)).toBe(true);
    }
  });
});
