import { ManualPaymentProvider } from './manual';
import type { PaymentProvider, PaymentProviderId } from './types';

export * from './types';
export { assertAmount } from './amount';
export { ManualPaymentProvider } from './manual';

/** Only Manual exists; a second adapter is built when a signed client needs it (DN-02). */
export function getPaymentProvider(id: PaymentProviderId): PaymentProvider {
  if (id === 'manual') return new ManualPaymentProvider();
  throw new Error(`Payment provider not implemented: ${id}`);
}
