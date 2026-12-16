import { randomUUID } from 'node:crypto';
import type { Capabilities, Ctx, PaymentProvider } from '@/server/payments/adapters';
import { UnsupportedCapability } from '@/server/payments/adapters';

// The deterministic stub processor of SPEC-3-05 section 9: links look like https://stub.pay.invalid/<id>.
// "Settling" is done by the test calling applyVerifiedPayment, which stands in for a signed fixture event.
export class StubProcessor implements PaymentProvider {
  readonly id = 'stripe' as const;
  readonly refunds: { paymentExternalId: string; amountMinor: number; key: string }[] = [];
  private seen = new Map<string, string>();
  failRefunds = false;

  capabilities(): Capabilities {
    return {
      paymentLink: true,
      invoice: false,
      refund: true,
      webhook: true,
      statusRead: true,
      partialPayment: true
    };
  }
  async connect(): Promise<never> {
    throw new UnsupportedCapability('stripe', 'connect');
  }
  async completeConnect(): Promise<never> {
    throw new UnsupportedCapability('stripe', 'completeConnect');
  }
  async createPaymentRequest(_ctx: Ctx, req: { idempotencyKey: string }) {
    let id = this.seen.get(req.idempotencyKey);
    if (!id) {
      id = `stub_${randomUUID().slice(0, 8)}`;
      this.seen.set(req.idempotencyKey, id);
    }
    return { externalId: id, url: `https://stub.pay.invalid/${id}`, status: 'open' as const };
  }
  async readStatus() {
    return { status: 'open' as const, amountPaidMinor: 0 };
  }
  verifyWebhook() {
    return true;
  }
  parseEvent() {
    return { type: 'stub', externalId: null };
  }
  async refund(
    _ctx: Ctx,
    input: { paymentExternalId: string; amountMinor: number; idempotencyKey: string }
  ) {
    if (this.failRefunds) throw new Error('processor down');
    this.refunds.push({
      paymentExternalId: input.paymentExternalId,
      amountMinor: input.amountMinor,
      key: input.idempotencyKey
    });
    return { externalId: `stub_ref_${this.refunds.length}` };
  }
  async disconnect() {}
  async health() {
    return { health: 'ok' as const, detail: 'stub' };
  }
}

export const stubCtx = (tenantId: string): Ctx => ({
  tenantId,
  connectionId: '99999999-9999-4999-8999-999999999999',
  connectionStatus: 'active'
});
