import { describe, it, expect } from 'vitest';
import {
  thirtyDayFix,
  founderReactivationRevShare,
  MODE_LABEL,
  DRAFT_MODE_NOTE
} from '@/server/proposals/modes';
import {
  MANAGED_AI_TEAM_LABEL,
  PLACEMENT_LABEL,
  BUNDLED_INTO
} from '@/server/agency/catalog-placement';

describe('proposal modes (draft)', () => {
  it('30-day fix is paid 50/50 and leads into a Managed AI Team fee', () => {
    const f = thirtyDayFix({
      fixFeeCents: 300001,
      managedAiTeamMonthlyCents: 60000
    });
    expect(f.fixDays).toBe(30);
    expect(f.schedule.map((s) => [s.label, s.cents])).toEqual([
      ['At signing', 150000],
      ['At completion', 150001]
    ]);
    expect(f.managedAiTeamMonthlyCents).toBe(60000);
    expect(f.draft).toBe(true);
  });

  it('30-day fix rejects bad money', () => {
    expect(() => thirtyDayFix({ fixFeeCents: -1 })).toThrow();
    expect(() => thirtyDayFix({ fixFeeCents: 100, managedAiTeamMonthlyCents: 1.5 })).toThrow();
    expect(thirtyDayFix({ fixFeeCents: 100 }).managedAiTeamMonthlyCents).toBeNull();
  });

  it('founder reactivation rev-share is 25% and only for the first 3 founders', () => {
    const r = founderReactivationRevShare({
      founderSlot: 3,
      bookedRevenueCents: 1_000_001
    });
    expect([r.revShareBps, r.shareCents, r.draft]).toEqual([2500, 250000, true]);
    expect(() => founderReactivationRevShare({ founderSlot: 4, bookedRevenueCents: 0 })).toThrow();
    expect(() => founderReactivationRevShare({ founderSlot: 0, bookedRevenueCents: 0 })).toThrow();
  });

  it('labels follow the locked terms', () => {
    expect(MANAGED_AI_TEAM_LABEL).toBe('Managed AI Team');
    expect(MODE_LABEL.founder_reactivation_revshare).toContain('DRAFT');
    expect(DRAFT_MODE_NOTE).not.toMatch(/—/);
    expect(PLACEMENT_LABEL.custom_project).toBe('Custom-project wedge');
    expect(BUNDLED_INTO).toEqual({
      ai_receptionist: 'speed_to_lead',
      estimate_reminders: 'quote_follow_up'
    });
  });
});
