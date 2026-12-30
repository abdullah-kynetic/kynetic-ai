// KOS-117: offline checks that the sample remodeler demo labels its data and sends nothing.
// Synthetic data and fake providers only. Any unmocked network call fails the test.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { installOfflineGuard, networkAttempts } from "../helpers/offline-guard";

const dbConnects: string[] = [];
vi.mock("postgres", () => ({
  default: (url: string) => {
    dbConnects.push(url);
    throw new Error("offline guard: postgres connect attempted");
  },
}));
// A fake sender that counts. Nothing in the demo path may call it.
const sender = { sms: 0, email: 0, voice: 0 };
vi.mock("@/server/messaging", () => ({
  sendSms: () => (sender.sms += 1),
  sendEmail: () => (sender.email += 1),
}));
vi.mock("@/app/dashboard/demo/_lib/context", () => ({
  demoContext: async () => ({
    ctx: { tenantId: "t", userId: "u", role: "owner" },
    businessName: "Sample Remodeling Co.",
  }),
}));
vi.mock("@/components/layout/page-container", () => ({
  PortalPageContainer: (p: { children?: unknown }) =>
    createElement("main", null, p.children as never),
}));

// Fake transaction: records every write, answers reads from canned rows.
const writes: string[] = [];
let rows: unknown[][] = [];
function chain(): unknown {
  const result = () => Promise.resolve(rows.shift() ?? []);
  const p: unknown = new Proxy(function () {}, {
    get: (_t, k) =>
      k === "then"
        ? (res: (v: unknown) => void, rej: (e: unknown) => void) =>
            result().then(res, rej)
        : () => p,
  });
  return p;
}
const fakeTx = {
  select: () => chain(),
  insert: () => (writes.push("insert"), chain()),
  update: () => (writes.push("update"), chain()),
  delete: () => (writes.push("delete"), chain()),
  execute: () => (writes.push("execute"), chain()),
};
vi.mock("@/server/tenancy", () => ({
  withTenant: (_c: unknown, fn: (tx: unknown) => unknown) => fn(fakeTx),
}));
vi.mock("@/server/modules", () => ({ requireModule: async () => undefined }));

import { DemoBanner } from "@/components/demo/demo-banner";
import { NotSentBadge } from "@/components/demo/not-sent-badge";
import DemoEstimatePage from "@/app/dashboard/demo/estimate/page";
import {
  BANNER_TEXT,
  ESTIMATE_DISCLAIMER,
  NOT_SENT_LABEL,
  SAMPLE_BEFORE_SLUG,
  SAMPLE_SLUG,
  isSampleDemoSlug,
} from "@/server/demo/sample-remodeling";
import { guardedSeed } from "@/server/demo/sample-remodeling-seed";
import { getQuoteFollowUps, getReactivationPreview } from "@/server/demo/views";

installOfflineGuard();

/** A synthetic tenant page, composed as dashboard/layout.tsx does: banner only for demo slugs. */
const tenantPage = (slug: string) =>
  renderToStaticMarkup(
    createElement(
      "div",
      null,
      isSampleDemoSlug(slug) ? createElement(DemoBanner) : null,
      createElement("main", null, "page"),
    ),
  );

describe("labels (demo-banner.tsx, not-sent-badge.tsx)", () => {
  it("a synthetic demo tenant page shows the banner text exactly", () => {
    for (const slug of [SAMPLE_SLUG, SAMPLE_BEFORE_SLUG]) {
      const html = tenantPage(slug);
      expect(html).toContain("Sample data. Demo only. Sending is off.");
      expect(html).toContain('data-testid="demo-banner"');
      expect(html).toContain('role="status"');
    }
    expect(BANNER_TEXT).toBe("Sample data. Demo only. Sending is off.");
  });
  it("a normal client page shows no banner", () => {
    expect(tenantPage("acme-roofing")).not.toContain("Sample data");
    expect(tenantPage("sample-remodeling-x")).not.toContain("Sample data");
  });
  it("the Not sent badge renders its label", () => {
    expect(renderToStaticMarkup(createElement(NotSentBadge))).toContain(
      `>${NOT_SENT_LABEL}<`,
    );
  });
  it("projected numbers show the estimates disclaimer directly after the numbers", async () => {
    const html = renderToStaticMarkup(await DemoEstimatePage());
    expect(html).toContain("6 jobs");
    expect(html).toContain("$150,000");
    expect(html).toContain(ESTIMATE_DISCLAIMER);
    expect(html.indexOf("estimate-numbers")).toBeLessThan(
      html.indexOf("estimate-disclaimer"),
    );
    expect(html.indexOf("$150,000")).toBeLessThan(
      html.indexOf(ESTIMATE_DISCLAIMER),
    );
  });
});

describe("seed guard (sample-remodeling-seed.ts)", () => {
  const safeEnv = { PROVIDER_MODE: "stub" };
  it("refuses a fake production database URL before any connection", async () => {
    const fake =
      "postgres://app:hunter2-fake@db.portal.kyneticai.com:5432/portal_prod";
    await expect(
      guardedSeed({ ...safeEnv, DATABASE_URL_SEED: fake }, { apply: true }),
    ).rejects.toThrow(/looks like production/);
    await expect(
      guardedSeed(
        { ...safeEnv, DATABASE_URL_SEED: fake },
        { apply: true, remove: true },
      ),
    ).rejects.toThrow(/refused/);
    expect(dbConnects).toEqual([]);
  });
  it("refuses an unknown host, an unreadable URL, a missing URL, NODE_ENV=production and live providers", async () => {
    const run = (env: Record<string, string>) =>
      guardedSeed({ ...safeEnv, ...env }, {});
    await expect(
      run({ DATABASE_URL_SEED: "postgres://u:p@db.example.org/app" }),
    ).rejects.toThrow(/not a local or staging/);
    await expect(run({ DATABASE_URL_SEED: "not a url" })).rejects.toThrow(
      /could not be read/,
    );
    await expect(run({})).rejects.toThrow(/DATABASE_URL_SEED/);
    await expect(
      run({
        DATABASE_URL_SEED: "postgres://u:p@localhost/x",
        NODE_ENV: "production",
      }),
    ).rejects.toThrow(/production/);
    await expect(
      run({
        DATABASE_URL_SEED: "postgres://u:p@localhost/x",
        PROVIDER_MODE: "live",
      }),
    ).rejects.toThrow(/PROVIDER_MODE=stub/);
    await expect(
      run({
        DATABASE_URL_SEED: "postgres://u:p@localhost/x",
        OUTBOUND_ENABLED: "true",
      }),
    ).rejects.toThrow(/OUTBOUND_ENABLED/);
    expect(dbConnects).toEqual([]);
  });
  it("never echoes the password in a refusal", async () => {
    const err = await guardedSeed(
      {
        ...safeEnv,
        DATABASE_URL_SEED: "postgres://app:s3cret-fake@prod.example.com/portal",
      },
      {},
    ).catch((e: Error) => e);
    expect((err as Error).message).not.toContain("s3cret-fake");
  });
});

describe("previews send nothing (views.ts)", () => {
  it("reactivation preview leaves every fake sender counter at zero and cannot launch", async () => {
    writes.length = 0;
    rows = [[{ requested: 800, customers: 320, leads: 480, eligible: 753 }]];
    const p = await getReactivationPreview({
      tenantId: "t",
      userId: "u",
      role: "owner",
    } as never);
    expect(p.canLaunch).toBe(false);
    expect(p.requested).toBe(800);
    expect(p.blocked).toBe(47);
    expect(p.message).toContain("Reply STOP");
    expect(writes).toEqual([]);
    expect(sender).toEqual({ sms: 0, email: 0, voice: 0 });
    expect(networkAttempts).toEqual([]);
  });
  it("quote follow-up preview reads steps in order and leaves sender counters at zero", async () => {
    writes.length = 0;
    rows = [
      [
        {
          id: "r1",
          automationId: "a1",
          status: "active",
          stopReason: null,
          currentStep: 2,
          nextRunAt: null,
          first: "Dana",
          last: "R.",
          dealTitle: "Kitchen",
          value: 4500000,
        },
      ],
      [1, 2, 3].map((p) => ({
        automationId: "a1",
        position: p,
        delayMinutes: p * 1440,
        body: `step ${p}`,
      })),
    ];
    const v = await getQuoteFollowUps({
      tenantId: "t",
      userId: "u",
      role: "owner",
    } as never);
    expect(v[0]!.steps.map((s) => s.state)).toEqual([
      "sent",
      "next",
      "pending",
    ]);
    expect(writes).toEqual([]);
    expect(sender).toEqual({ sms: 0, email: 0, voice: 0 });
    expect(networkAttempts).toEqual([]);
  });
});
