import { describe, expect, it } from 'vitest';
import { ManualPaymentProvider, assertAmount } from '@/server/payments/adapters';
import { ConnectionRevoked, PaymentValidationError } from '@/server/payments/adapters/types';
import { ctx } from './payment-provider-contract';

describe('payment adapter acceptance ids', () => {
  it('SPEC-3-03-A1 the manual adapter declares every capability as a boolean', () => {
    const caps = new ManualPaymentProvider().capabilities();
    for (const k of [
      'paymentLink',
      'invoice',
      'refund',
      'webhook',
      'statusRead',
      'partialPayment'
    ] as const) {
      expect(typeof caps[k]).toBe('boolean');
    }
  });

  it('SPEC-3-03-A5 a revoked connection refuses every adapter call', async () => {
    const p = new ManualPaymentProvider();
    const r = ctx('revoked');
    await expect(
      p.createPaymentRequest(r, { amountMinor: 100, currency: 'USD', idempotencyKey: 'k1' })
    ).rejects.toBeInstanceOf(ConnectionRevoked);
    await expect(
      p.refund(r, { paymentExternalId: 'p', amountMinor: 100, idempotencyKey: 'k2' })
    ).rejects.toBeInstanceOf(ConnectionRevoked);
    await expect(p.disconnect(r)).rejects.toBeInstanceOf(ConnectionRevoked);
    await expect(p.health(r)).rejects.toBeInstanceOf(ConnectionRevoked);
  });

  it('SPEC-3-03-A8 non-integer, negative, zero or non-USD amounts are rejected', () => {
    for (const n of [0, -5, 1.5, Number.NaN]) {
      expect(() => assertAmount(n, 'USD')).toThrow(PaymentValidationError);
    }
    expect(() => assertAmount(100, 'EUR')).toThrow(PaymentValidationError);
    expect(() => assertAmount(100, 'USD')).not.toThrow();
  });
});
