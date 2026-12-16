import { randomUUID } from "node:crypto";
import { assertAmount } from "./amount";
import {
  ConnectionRevoked,
  UnsupportedCapability,
  type Capabilities,
  type ConnectionPatch,
  type Ctx,
  type PaymentProvider,
} from "./types";

// Manual adapter (SPEC-3-03 section 9): record only. No processor, no network, no secrets.
const CAPS: Capabilities = {
  paymentLink: false,
  invoice: false,
  refund: true,
  webhook: false,
  statusRead: false,
  partialPayment: true,
};

function guard(ctx: Ctx) {
  if (ctx.connectionStatus === "revoked") throw new ConnectionRevoked();
}

export class ManualPaymentProvider implements PaymentProvider {
  readonly id = "manual" as const;
  private readonly seen = new Map<string, string>();

  capabilities(): Capabilities {
    return { ...CAPS };
  }

  private patch(): ConnectionPatch {
    return {
      status: "active",
      externalAccountId: null,
      capabilities: this.capabilities(),
    };
  }

  async connect(ctx: Ctx) {
    guard(ctx);
    return { connection: this.patch() };
  }

  async completeConnect(ctx: Ctx) {
    guard(ctx);
    return this.patch();
  }

  async createPaymentRequest(
    ctx: Ctx,
    req: Parameters<PaymentProvider["createPaymentRequest"]>[1],
  ) {
    guard(ctx);
    assertAmount(req.amountMinor, req.currency);
    const key = `${ctx.tenantId}:${req.idempotencyKey}`;
    let externalId = this.seen.get(key);
    if (!externalId) {
      externalId = randomUUID();
      this.seen.set(key, externalId);
    }
    return { externalId, url: null, status: "open" as const };
  }

  async readStatus(ctx: Ctx): Promise<never> {
    guard(ctx);
    throw new UnsupportedCapability(this.id, "readStatus");
  }

  verifyWebhook(): boolean {
    throw new UnsupportedCapability(this.id, "verifyWebhook");
  }

  parseEvent(): never {
    throw new UnsupportedCapability(this.id, "parseEvent");
  }

  async refund(
    ctx: Ctx,
    input: {
      paymentExternalId: string;
      amountMinor: number;
      idempotencyKey: string;
    },
  ) {
    guard(ctx);
    assertAmount(input.amountMinor, "USD");
    const key = `${ctx.tenantId}:refund:${input.idempotencyKey}`;
    let externalId = this.seen.get(key);
    if (!externalId) {
      externalId = randomUUID();
      this.seen.set(key, externalId);
    }
    return { externalId };
  }

  async disconnect(ctx: Ctx) {
    guard(ctx);
  }

  async health(ctx: Ctx) {
    guard(ctx);
    return {
      health: "ok" as const,
      detail: "Manual recording is always available.",
    };
  }
}
