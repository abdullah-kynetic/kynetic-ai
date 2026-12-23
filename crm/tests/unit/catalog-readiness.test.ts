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

  it('SPEC-PR-03-A2 four are existing and five are catalog only; existing ones name real modules', () => {
    const rows = NINE.map((k) => readinessFor(k)!);
    expect(rows.filter((r) => r.status === 'existing')).toHaveLength(4);
    expect(rows.filter((r) => r.status === 'catalog_only')).toHaveLength(5);
    for (const r of rows.filter((x) => x.status === 'existing')) {
      expect(r.modules.length).toBeGreaterThan(0);
      for (const m of r.modules) expect(MODULE_KEYS as readonly string[]).toContain(m);
    }
    for (const r of rows.filter((x) => x.status === 'catalog_only')) expect(r.modules).toEqual([]);
    expect(Object.keys(CATALOG_READINESS).sort()).toEqual([...NINE].sort());
  });

  it('SPEC-PR-03-A3 an unknown key has no readiness', () => {
    expect(readinessFor('hand_added_system')).toBeNull();
  });
});
