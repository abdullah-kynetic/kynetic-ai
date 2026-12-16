import { describe, expect, it } from "vitest";
import {
  ConnectionRevoked,
  UnsupportedCapability,
  type Ctx,
  type PaymentProvider,
} from "@/server/payments/adapters/types";

export const ctx = (status: Ctx["connectionStatus"] = "active"): Ctx => ({
  tenantId: "t1",
  connectionId: "c1",
  connectionStatus: status,
});

/** SPEC-3-03-A1 shared contract: every adapter implements each method or declares it unsupported. */
export function paymentProviderContract(
  name: string,
  make: () => PaymentProvider,
) {
  describe(`SPEC-3-03-A1 contract: ${name}`, () => {
    it("SPEC-3-03-A1 exposes a full capability map", () => {
      const caps = make().capabilities();
      for (const k of [
        "paymentLink",
        "invoice",
        "refund",
        "webhook",
        "statusRead",
        "partialPayment",
      ] as const) {
        expect(typeof caps[k]).toBe("boolean");
      }
    });

    it("SPEC-3-03-A1 unsupported methods throw UnsupportedCapability", async () => {
      const p = make();
      const caps = p.capabilities();
      if (!caps.statusRead) {
        await expect(
          p.readStatus(ctx(), { externalId: "x", kind: "payment" }),
        ).rejects.toBeInstanceOf(UnsupportedCapability);
      }
      if (!caps.webhook) {
        expect(() => p.verifyWebhook("{}", new Headers(), "s")).toThrow(
          UnsupportedCapability,
        );
        expect(() => p.parseEvent("{}")).toThrow(UnsupportedCapability);
      }
    });

    it("SPEC-3-03-A1 create request is idempotent and returns open", async () => {
      const p = make();
      const req = {
        amountMinor: 5000,
        currency: "USD" as const,
        idempotencyKey: "k1",
      };
      const a = await p.createPaymentRequest(ctx(), req);
      const b = await p.createPaymentRequest(ctx(), req);
      expect(a.status).toBe("open");
      expect(b.externalId).toBe(a.externalId);
      if (!p.capabilities().paymentLink) expect(a.url).toBeNull();
    });

    it("SPEC-3-03-A5 revoked connection refuses every call", async () => {
      const p = make();
      const r = ctx("revoked");
      await expect(p.connect(r, {})).rejects.toBeInstanceOf(ConnectionRevoked);
      await expect(p.completeConnect(r, {})).rejects.toBeInstanceOf(
        ConnectionRevoked,
      );
      await expect(
        p.createPaymentRequest(r, {
          amountMinor: 100,
          currency: "USD",
          idempotencyKey: "k",
        }),
      ).rejects.toBeInstanceOf(ConnectionRevoked);
      await expect(
        p.readStatus(r, { externalId: "x", kind: "payment" }),
      ).rejects.toBeInstanceOf(ConnectionRevoked);
      await expect(
        p.refund(r, {
          paymentExternalId: "x",
          amountMinor: 100,
          idempotencyKey: "k",
        }),
      ).rejects.toBeInstanceOf(ConnectionRevoked);
      await expect(p.disconnect(r)).rejects.toBeInstanceOf(ConnectionRevoked);
      await expect(p.health(r)).rejects.toBeInstanceOf(ConnectionRevoked);
    });

    it("SPEC-3-03-A8 rejects bad amounts and currencies", async () => {
      const p = make();
      for (const amountMinor of [0, -5, 1.5, Number.NaN]) {
        await expect(
          p.createPaymentRequest(ctx(), {
            amountMinor,
            currency: "USD",
            idempotencyKey: "a",
          }),
        ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
      }
      await expect(
        p.createPaymentRequest(ctx(), {
          amountMinor: 100,
          currency: "EUR" as "USD",
          idempotencyKey: "b",
        }),
      ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    });

    it("SPEC-3-03-A9 refund returns a new id, same key is idempotent", async () => {
      const p = make();
      const a = await p.refund(ctx(), {
        paymentExternalId: "p",
        amountMinor: 100,
        idempotencyKey: "r1",
      });
      const b = await p.refund(ctx(), {
        paymentExternalId: "p",
        amountMinor: 100,
        idempotencyKey: "r1",
      });
      expect(b.externalId).toBe(a.externalId);
    });
  });
}
