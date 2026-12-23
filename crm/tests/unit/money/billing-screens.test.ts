import { describe, expect, it } from 'vitest';
import {
  actionCanDecide,
  actionLabel,
  bpsToPercent,
  percentToBps,
  rebillApproveState,
  runLabel
} from '@/components/money/billing-screens';

describe('SPEC-3-10-A7 tax settings screen helpers', () => {
  it('SPEC-3-10-A7: a typed percent becomes basis points and anything above 30 or malformed is refused', () => {
    expect(percentToBps('7.25')).toBe(725);
    expect(percentToBps('8%')).toBe(800);
    expect(percentToBps('30')).toBe(3000);
    expect(percentToBps('30.01')).toBeNull();
    expect(percentToBps('-1')).toBeNull();
    expect(percentToBps('abc')).toBeNull();
    expect(percentToBps('')).toBeNull();
  });
  it('SPEC-3-10-A7: basis points show back as the percent the owner typed', () => {
    expect(bpsToPercent(725)).toBe('7.25');
    expect(bpsToPercent(800)).toBe('8');
    expect(bpsToPercent(null)).toBe('');
  });
});

describe('SPEC-3-09-A11 collections screen helpers', () => {
  it('SPEC-3-09-A11: only a reminder waiting for approval offers Approve and Skip', () => {
    expect(actionCanDecide('pending_approval')).toBe(true);
    for (const s of ['approved', 'sending', 'sent', 'blocked', 'skipped', 'cancelled'])
      expect(actionCanDecide(s)).toBe(false);
  });
  it('SPEC-3-09-A11: every action state has a plain label', () => {
    expect(actionLabel('pending_approval')).toBe('Waiting for your approval');
    expect(actionLabel('blocked')).toBe('Held back');
  });
});

describe('SPEC-3-08-A10 usage rebilling screen helpers', () => {
  it('SPEC-3-08-A10: approve is offered only for a preview with the flag on, and unknown-cost days need an acknowledgement', () => {
    expect(rebillApproveState({ status: 'preview', hasUnknownCost: false }, true)).toBe('ok');
    expect(rebillApproveState({ status: 'preview', hasUnknownCost: true }, true)).toBe('needs_ack');
    expect(rebillApproveState({ status: 'preview', hasUnknownCost: false }, false)).toBe(
      'flag_off'
    );
    expect(rebillApproveState({ status: 'invoiced', hasUnknownCost: false }, true)).toBe(
      'not_preview'
    );
  });
  it('SPEC-3-08-A10: run states have labels', () => {
    expect(runLabel('preview')).toBe('Preview');
  });
});
