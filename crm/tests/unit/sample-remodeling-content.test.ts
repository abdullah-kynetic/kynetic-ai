import { describe, expect, it } from 'vitest';
import {
  AUDIT_BOARD_NAME,
  AUDIT_FIELDS,
  AUDIT_GAPS,
  SYSTEMS_OVERVIEW
} from '@/server/demo/sample-remodeling-content';

describe('SPEC-DEMO-D08 the audit numbers form', () => {
  it('SPEC-DEMO-D08 has exactly the eight audit inputs, each with a sample value', () => {
    expect(AUDIT_FIELDS.map((f) => f.key)).toEqual([
      'newLeads',
      'leadToJobRate',
      'missedCalls',
      'quotesSent',
      'quoteCloseRate',
      'pastContacts',
      'avgJobRevenue',
      'locations'
    ]);
    for (const f of AUDIT_FIELDS) {
      expect(f.label.length).toBeGreaterThan(5);
      expect(Number.isFinite(f.sample)).toBe(true);
    }
  });

  it('SPEC-DEMO-D08 shows no Kynetic price anywhere in the field text', () => {
    const text = JSON.stringify(AUDIT_FIELDS);
    expect(text).not.toMatch(/setup|monthly|\/mo|per month fee|founder|discount/i);
  });
});

describe('SPEC-DEMO-D12 the public-info audit board', () => {
  it('SPEC-DEMO-D12 lists seven gaps G1 to G7, each mapped to a system or marked not Phase 1', () => {
    expect(AUDIT_GAPS.map((g) => g.id)).toEqual(['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7']);
    for (const g of AUDIT_GAPS) {
      expect(g.seen.length).toBeGreaterThan(20);
      expect(g.system.length).toBeGreaterThan(3);
    }
    expect(AUDIT_GAPS[6]!.system).toMatch(/not phase 1/i);
  });

  it('SPEC-DEMO-D12 names the business only as Remodeler X and carries no identifying detail', () => {
    expect(AUDIT_BOARD_NAME).toBe('Remodeler X');
    const text = JSON.stringify(AUDIT_GAPS);
    // No address, link, phone, email or place cues; counts are ranges, not exact numbers.
    expect(text).not.toMatch(
      /https?:|www\.|@|\d{3}[- ]\d{4}|\b(street|st\.|ave|county|city of)\b/i
    );
  });
});

describe('SPEC-DEMO-D13 the five systems overview', () => {
  it('SPEC-DEMO-D13 lists the five Phase 1 systems in order, each linking to a demo screen', () => {
    expect(SYSTEMS_OVERVIEW.map((s) => s.key)).toEqual([
      'speed_to_lead',
      'missed_call_textback',
      'quote_followup',
      'reactivation',
      'review_requests'
    ]);
    for (const s of SYSTEMS_OVERVIEW) {
      expect(s.href).toMatch(/^\/dashboard\/(demo\/|messages|reviews)/);
      expect(s.does.length).toBeGreaterThan(20);
    }
  });

  it('SPEC-DEMO-D13 claims no results, ratings or guarantees', () => {
    const text = JSON.stringify(SYSTEMS_OVERVIEW);
    expect(text).not.toMatch(/guarantee|more jobs|more revenue|increase|stars?\b|testimonial|%/i);
  });
});
