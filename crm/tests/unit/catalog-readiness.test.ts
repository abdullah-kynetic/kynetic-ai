import { describe, it, expect } from 'vitest';
import { CATALOG_READINESS, readinessFor } from '@/server/agency/catalog-readiness';
import { MODULE_KEYS } from '@/server/modules/keys';

const NINE = [
  'quote_follow_up',
  'reactivation',
  'speed_to_lead',
  'review_requests',
  'full_seo',
  'ai_receptionist',
  'estimate_reminders',
  'referral_requests',
  'quote_calculator'
];

describe('SPEC-PR-03 catalog readiness', () => {
  it('SPEC-PR-03-A1 each of the nine seeded keys has a readiness value', () => {
    for (const k of NINE) expect(readinessFor(k), k).not.toBeNull();
  });

  it('SPEC-PR-03-A2 all nine are existing and none is catalog only; existing ones name real modules', () => {
    const rows = NINE.map((k) => readinessFor(k)!);
    expect(rows.filter((r) => r.status === 'existing')).toHaveLength(9);
    expect(rows.filter((r) => r.status === 'catalog_only')).toHaveLength(0);
    // estimate_reminders has no module key of its own (SPEC-ER-01 section 4); every other one names real keys.
    for (const k of NINE.filter((x) => x !== 'estimate_reminders')) {
      const r = readinessFor(k)!;
      expect(r.modules.length, k).toBeGreaterThan(0);
      for (const m of r.modules) expect(MODULE_KEYS as readonly string[]).toContain(m);
    }
    expect(readinessFor('estimate_reminders')!.modules).toEqual([]);
    expect(Object.keys(CATALOG_READINESS).sort()).toEqual([...NINE].sort());
  });

  it('SPEC-PR-03-A4 bundled systems name the catalog row they are sold inside', () => {
    expect(readinessFor('ai_receptionist')!.bundledInto).toBe('speed_to_lead');
    expect(readinessFor('estimate_reminders')!.bundledInto).toBe('quote_follow_up');
  });

  it('SPEC-PR-03-A3 an unknown key has no readiness', () => {
    expect(readinessFor('hand_added_system')).toBeNull();
  });
});
