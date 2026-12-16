// SPEC-3-03 section 9: processor-agnostic payment provider contract.
// Amounts are integer minor units plus ISO currency. No card data ever crosses this interface.

export type PaymentProviderId =
  | "manual"
  | "stripe"
  | "square"
  | "quickbooks"
  | "paypal";
export type CurrencyCode = "USD";

export interface Capabilities {
  paymentLink: boolean;
  invoice: boolean;
  refund: boolean;
  webhook: boolean;
  statusRead: boolean;
  partialPayment: boolean;
}

export type Health = "ok" | "auth_failed" | "rate_limited" | "down";
export type ConnectionStatus =
  | "pending"
  | "active"
  | "degraded"
  | "disconnected"
  | "revoked";

export interface Ctx {
  tenantId: string;
  connectionId: string;
  /** 'revoked' connections refuse every adapter call (SPEC-3-03-A5). */
  connectionStatus: ConnectionStatus;
}

export interface ConnectInput {
  returnUrl?: string;
  state?: string;
}

export interface ConnectionPatch {
  status: ConnectionStatus;
  externalAccountId: string | null;
  capabilities: Capabilities;
}

export interface PaymentRequestInput {
  amountMinor: number;
  currency: CurrencyCode;
  description?: string;
  idempotencyKey: string;
}

export interface ObservedState {
  status: "open" | "paid" | "partial" | "failed" | "refunded" | "unknown";
  amountPaidMinor: number;
}

export type StatusRef = {
  externalId: string;
  kind: "payment_request" | "invoice" | "payment" | "refund" | "dispute";
};

export interface ParsedEvent {
  type: string;
  externalId: string | null;
}

export interface PaymentProvider {
  readonly id: PaymentProviderId;
  capabilities(): Capabilities;
  connect(
    ctx: Ctx,
    input: ConnectInput,
  ): Promise<{ authorizeUrl?: string; connection: ConnectionPatch }>;
  completeConnect(
    ctx: Ctx,
    query: Record<string, string>,
  ): Promise<ConnectionPatch>;
  createPaymentRequest(
    ctx: Ctx,
    req: PaymentRequestInput,
  ): Promise<{ externalId: string; url: string | null; status: "open" }>;
  readStatus(ctx: Ctx, ref: StatusRef): Promise<ObservedState>;
  verifyWebhook(raw: string, headers: Headers, secret: string): boolean;
  parseEvent(raw: string): ParsedEvent;
  refund(
    ctx: Ctx,
    input: {
      paymentExternalId: string;
      amountMinor: number;
      idempotencyKey: string;
    },
  ): Promise<{ externalId: string }>;
  disconnect(ctx: Ctx): Promise<void>;
  health(ctx: Ctx): Promise<{ health: Health; detail: string }>;
}

export class UnsupportedCapability extends Error {
  constructor(
    public readonly provider: PaymentProviderId,
    public readonly method: string,
  ) {
    super(`${provider} does not support ${method}`);
    this.name = "UnsupportedCapability";
  }
}

export class ConnectionRevoked extends Error {
  constructor() {
    super("Payment connection is revoked");
    this.name = "ConnectionRevoked";
  }
}

export class PaymentValidationError extends Error {
  readonly code = "VALIDATION_FAILED";
  constructor(message: string) {
    super(message.slice(0, 200));
    this.name = "PaymentValidationError";
  }
}
