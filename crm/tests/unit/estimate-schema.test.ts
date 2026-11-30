import { describe, expect, it } from 'vitest';
import { estimateKey, estimatePayloadSchema } from '@/server/shop/estimates';
import { SAMPLE_ESTIMATES } from '../fixtures/estimates/samples';

describe('estimate payload', () => {
  it('accepts the fake samples and normalizes the phone', () => {
    const e = estimatePayloadSchema.parse(SAMPLE_ESTIMATES.insurance);
    expect(e.phone).toBe('+12535550101');
    expect(e.status).toBe('quoted');
    expect(e.paymentType).toBe('insurance');
  });

  it('needs an estimate or claim number', () => {
    const { estimateNumber, claimNumber, ...rest } = SAMPLE_ESTIMATES.insurance!;
    void estimateNumber;
    void claimNumber;
    expect(estimatePayloadSchema.safeParse(rest).success).toBe(false);
  });

  it('refuses "cash" and any unknown payment type or key', () => {
    expect(
      estimatePayloadSchema.safeParse({
        ...SAMPLE_ESTIMATES.outOfPocket,
        paymentType: 'cash'
      }).success
    ).toBe(false);
    expect(
      estimatePayloadSchema.safeParse({
        ...SAMPLE_ESTIMATES.outOfPocket,
        surprise: 1
      }).success
    ).toBe(false);
  });

  it('refuses an insurer on an out-of-pocket estimate and a bad phone', () => {
    expect(
      estimatePayloadSchema.safeParse({
        ...SAMPLE_ESTIMATES.outOfPocket,
        insurer: 'X Mutual'
      }).success
    ).toBe(false);
    expect(
      estimatePayloadSchema.safeParse({
        ...SAMPLE_ESTIMATES.outOfPocket,
        phone: '123'
      }).success
    ).toBe(false);
  });

  it('keys on the estimate number, then the claim number, ignoring case and spaces', () => {
    expect(estimateKey({ estimateNumber: 'est-1 ', claimNumber: 'c' })).toBe('EST-1');
    expect(estimateKey({ claimNumber: 'clm test 9' })).toBe('CLMTEST9');
  });
});
