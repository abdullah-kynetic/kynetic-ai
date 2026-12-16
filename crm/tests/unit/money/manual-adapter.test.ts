import { describe, expect, it } from "vitest";
import {
  ManualPaymentProvider,
  getPaymentProvider,
} from "@/server/payments/adapters";
import { paymentProviderContract, ctx } from "./payment-provider-contract";

paymentProviderContract("manual", () => new ManualPaymentProvider());

describe("Manual adapter", () => {
  it("SPEC-3-03 declares record-only capabilities", () => {
    expect(new ManualPaymentProvider().capabilities()).toEqual({
      paymentLink: false,
      invoice: false,
      refund: true,
      webhook: false,
      statusRead: false,
      partialPayment: true,
    });
  });

  it("SPEC-3-03 connect is active with no external account", async () => {
    const r = await new ManualPaymentProvider().connect(ctx());
    expect(r.connection).toMatchObject({
      status: "active",
      externalAccountId: null,
    });
  });

  it("SPEC-3-03 health is ok and registry returns manual only", async () => {
    expect((await new ManualPaymentProvider().health(ctx())).health).toBe("ok");
    expect(getPaymentProvider("manual").id).toBe("manual");
    expect(() => getPaymentProvider("stripe")).toThrow();
  });

  it("SPEC-3-03-A10 no card data fields in the adapter contract", async () => {
    const fs = await import("node:fs");
    const dir = "src/server/payments/adapters";
    const text = fs
      .readdirSync(dir)
      .map((f) => fs.readFileSync(`${dir}/${f}`, "utf8"))
      .join("\n");
    expect(text).not.toMatch(/card_?number|cvc|\bpan\b/i);
  });
});
