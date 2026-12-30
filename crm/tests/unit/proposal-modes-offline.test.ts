// KOS-104. Offline characterization of the draft proposal modes and how a synthetic catalog proposal renders.
// Records current behavior only. No price is approved or changed. Any real network call fails the test.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import net from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DRAFT_FOUNDER_REVSHARE_BPS,
  DRAFT_FOUNDER_REVSHARE_SLOTS,
  DRAFT_MODE_NOTE,
  MODE_LABEL,
  founderReactivationRevShare,
  thirtyDayFix,
} from "@/server/proposals/modes";
import { composeCatalogQuote } from "@/server/proposals/catalog-quote";
import {
  paymentSchedule,
  FIRST_HALF_LINE,
  ESTIMATE_LINE,
} from "@/server/proposals/lines";
import {
  pricingLines,
  renderProposalPdf,
  PRICING_PLACEHOLDER,
} from "@/server/proposals/pdf";
import {
  addDays,
  addMonths,
  priceTerm,
  MINIMUM_TERM_DAYS,
} from "@/server/agency/contract-terms";
import { applyFounderPercent } from "@/server/agency/founder";

let fetchSpy: ReturnType<typeof vi.fn>;
let connectSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  fetchSpy = vi.fn(() => {
    throw new Error("Unmocked network call: fetch");
  });
  vi.stubGlobal("fetch", fetchSpy);
  connectSpy = vi
    .spyOn(net.Socket.prototype, "connect")
    .mockImplementation(() => {
      throw new Error("Unmocked network call: socket");
    });
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(connectSpy).not.toHaveBeenCalled();
  connectSpy.mockRestore();
  vi.unstubAllGlobals();
});

/** Current draft price of one catalog system, read from the seed migration (migration 1650). */
function draftPrice(key: string) {
  const sql = readFileSync(
    join(__dirname, "../../drizzle/1650_catalog_playbook_alignment.sql"),
    "utf8",
  );
  const m = new RegExp(
    `\\(p_tenant,'${key}','([^']+)',1,(\\d+),(\\d+),(true|false),'draft'`,
  ).exec(sql);
  if (!m) throw new Error(`no draft seed row for ${key}`);
  return {
    name: m[1]!,
    setupCents: Number(m[2]),
    monthlyCents: Number(m[3]),
    needsConsent: m[4] === "true",
  };
}

const quote = (key: string, over: Record<string, unknown> = {}) => {
  const p = draftPrice(key);
  return composeCatalogQuote({
    picked: [
      { key, name: p.name, needsConsent: p.needsConsent, status: "draft" },
    ],
    formula: [{ key, setupCents: p.setupCents, monthlyCents: p.monthlyCents }],
    overrides: [],
    founderPercent: null,
    term: "minimum",
    termDiscount6Percent: 0,
    termDiscount12Percent: 0,
    consentOnFile: false,
    ...over,
  });
};

describe("KOS-104 synthetic proposal renders the current draft price", () => {
  it("Speed to Lead: quote, schedule and rendered text carry 3000.00 setup and 600.00 monthly, marked draft", () => {
    const q = quote("speed_to_lead");
    expect(q.lines).toHaveLength(1);
    expect([
      q.lines[0]!.setupCents,
      q.lines[0]!.monthlyCents,
      q.lines[0]!.draft,
    ]).toEqual([300000, 60000, true]);
    expect(q.lines[0]!.source).toBe("formula");
    expect([q.final.setupCents, q.final.monthlyCents]).toEqual([300000, 60000]);
    expect(q.schedule.map((s) => s.cents)).toEqual([150000, 150000]);
    expect(q.schedule.reduce((t, s) => t + s.cents, 0)).toBe(
      q.final.setupCents,
    );

    const text = pricingLines({
      setupCents: q.final.setupCents,
      monthlyCents: q.final.monthlyCents,
      installments: q.schedule.map((s) => s.cents),
      firstHalfNonRefundable: true,
      showEstimateLine: true,
    });
    expect(text).toEqual([
      "Setup: $3,000",
      "Setup paid in 2 parts: $1,500, $1,500",
      FIRST_HALF_LINE,
      "Managed AI Team: $600 a month",
      ESTIMATE_LINE,
    ]);
  });

  it("each seeded system renders its own recorded draft price", () => {
    const recorded: Record<string, [number, number]> = {
      quote_follow_up: [200000, 40000],
      reactivation: [150000, 30000],
      speed_to_lead: [300000, 60000],
      review_requests: [100000, 20000],
      referral_requests: [100000, 20000],
      full_seo: [250000, 100000],
      quote_calculator: [250000, 30000],
    };
    for (const [key, [setup, monthly]] of Object.entries(recorded)) {
      const q = quote(key);
      expect([q.final.setupCents, q.final.monthlyCents], key).toEqual([
        setup,
        monthly,
      ]);
    }
  });

  it('the rendered PDF contains the draft price and the "Draft for internal review" banner', async () => {
    const q = quote("speed_to_lead");
    const bytes = await renderProposalPdf({
      title: "Synthetic proposal",
      dealTitle: "Synthetic Remodeling Co",
      problem: "p",
      solution: "s",
      roadmap: "r",
      roi: "x",
      pricing: {
        setupCents: q.final.setupCents,
        monthlyCents: q.final.monthlyCents,
        installments: q.schedule.map((s) => s.cents),
      },
    });
    const text = Buffer.from(bytes).toString("latin1");
    expect(text.startsWith("%PDF")).toBe(true);
    // pdfkit writes kerned hex strings in TJ arrays; join the pieces of each line back into text.
    const lines = text
      .split("\n")
      .filter((l) => l.endsWith(" TJ"))
      .map((l) =>
        [...l.matchAll(/<([0-9a-f]*)>/gi)]
          .map((m) => Buffer.from(m[1]!, "hex").toString("latin1"))
          .join(""),
      );
    expect(lines).toContain("Setup: $3,000");
    expect(lines).toContain("Managed AI Team: $600 a month");
    expect(lines).toContain("Draft for internal review");
  });

  it("no saved terms renders the placeholder, never a price", () => {
    expect(pricingLines(null)).toEqual([PRICING_PLACEHOLDER]);
    expect(pricingLines(undefined)).toEqual([PRICING_PLACEHOLDER]);
  });

  it("draft pricing is flagged unapproved at quote level; pdf pricing lines carry no draft wording (see defects)", () => {
    expect(quote("reactivation").lines[0]!.draft).toBe(true);
    // An approved pick is not flagged draft.
    const p = draftPrice("reactivation");
    const approved = composeCatalogQuote({
      picked: [
        {
          key: "reactivation",
          name: p.name,
          needsConsent: true,
          status: "approved",
        },
      ],
      formula: [
        {
          key: "reactivation",
          setupCents: p.setupCents,
          monthlyCents: p.monthlyCents,
        },
      ],
      overrides: [],
      founderPercent: null,
      term: "minimum",
      termDiscount6Percent: 0,
      termDiscount12Percent: 0,
      consentOnFile: true,
    });
    expect(approved.lines[0]!.draft).toBe(false);
    // Characterization: pricingLines has no draft marker today.
    expect(
      pricingLines({
        setupCents: 150000,
        monthlyCents: 30000,
        installments: [],
      }).join(" "),
    ).not.toMatch(/draft|unapproved/i);
  });

  it("reactivation needs consent: flagged when none on file, not flagged when on file", () => {
    expect(quote("reactivation").flags.map((f) => f.key)).toEqual([
      "reactivation",
    ]);
    expect(quote("reactivation", { consentOnFile: true }).flags).toEqual([]);
    expect(quote("speed_to_lead").flags).toEqual([]);
  });

  it("a hand override wins over the draft price and is recorded; it needs a reason", () => {
    const q = quote("speed_to_lead", {
      overrides: [
        { key: "speed_to_lead", setupCents: 250000, reason: "synthetic test" },
      ],
    });
    expect([
      q.lines[0]!.setupCents,
      q.lines[0]!.source,
      q.lines[0]!.formulaSetupCents,
    ]).toEqual([250000, "override", 300000]);
    expect(() =>
      quote("speed_to_lead", {
        overrides: [{ key: "speed_to_lead", setupCents: 1, reason: " " }],
      }),
    ).toThrow("reason");
    expect(() =>
      quote("speed_to_lead", {
        overrides: [{ key: "nope", setupCents: 1, reason: "abc" }],
      }),
    ).toThrow("Unknown system");
    expect(() =>
      quote("speed_to_lead", {
        overrides: [{ key: "speed_to_lead", setupCents: 0.5, reason: "abc" }],
      }),
    ).toThrow("Invalid price");
  });
});

describe("KOS-104 30-day fix, paid 50/50", () => {
  it("two payments add up to the total, for even, odd, zero and one-cent fees", () => {
    for (const fee of [0, 1, 2, 3, 99999, 100000, 300001, 100_000_000]) {
      const f = thirtyDayFix({ fixFeeCents: fee });
      expect(f.schedule, String(fee)).toHaveLength(2);
      expect(
        f.schedule.reduce((t, s) => t + s.cents, 0),
        String(fee),
      ).toBe(fee);
      expect(f.schedule[0]!.cents).toBe(Math.floor(fee / 2));
      expect(f.schedule[1]!.cents).toBeGreaterThanOrEqual(f.schedule[0]!.cents);
    }
  });

  it("labels, refundability and draft flag", () => {
    const f = thirtyDayFix({
      fixFeeCents: 200000,
      managedAiTeamMonthlyCents: 40000,
    });
    expect(f.schedule).toEqual([
      { label: "At signing", cents: 100000, refundable: false },
      { label: "At completion", cents: 100000, refundable: true },
    ]);
    expect([f.mode, f.fixDays, f.draft, f.managedAiTeamMonthlyCents]).toEqual([
      "thirty_day_fix",
      30,
      true,
      40000,
    ]);
    expect(
      thirtyDayFix({ fixFeeCents: 100, managedAiTeamMonthlyCents: 0 })
        .managedAiTeamMonthlyCents,
    ).toBe(0);
    expect(
      thirtyDayFix({ fixFeeCents: 100, managedAiTeamMonthlyCents: null })
        .managedAiTeamMonthlyCents,
    ).toBeNull();
  });

  it("invalid quantities throw", () => {
    for (const fee of [
      -1,
      0.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "100" as unknown as number,
    ])
      expect(() => thirtyDayFix({ fixFeeCents: fee }), String(fee)).toThrow(
        "Invalid fix fee",
      );
    for (const m of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
      expect(
        () => thirtyDayFix({ fixFeeCents: 100, managedAiTeamMonthlyCents: m }),
        String(m),
      ).toThrow("Invalid Managed AI Team fee");
  });

  it("characterization: no upper cap (other pricing code caps cents at 100,000,000)", () => {
    expect(
      thirtyDayFix({ fixFeeCents: 100_000_002 }).schedule.reduce(
        (t, s) => t + s.cents,
        0,
      ),
    ).toBe(100_000_002);
  });

  it("paymentSchedule is the same 50/50 split with non-refundable first half", () => {
    expect(paymentSchedule(5)).toEqual([
      { label: "At signing", cents: 2, refundable: false },
      { label: "At go-live", cents: 3, refundable: true },
    ]);
  });
});

describe("KOS-104 founder reactivation revenue-share (draft)", () => {
  it("draft constants and labels", () => {
    expect([DRAFT_FOUNDER_REVSHARE_BPS, DRAFT_FOUNDER_REVSHARE_SLOTS]).toEqual([
      2500, 3,
    ]);
    expect(MODE_LABEL.founder_reactivation_revshare).toBe(
      "Founder reactivation rev-share (DRAFT)",
    );
    expect(DRAFT_MODE_NOTE).toBe(
      "Draft terms. Not approved, not sent, and not reviewed by counsel.",
    );
  });

  it("share rounds down to a whole cent (floor), never above the exact share", () => {
    expect(
      founderReactivationRevShare({ founderSlot: 1, bookedRevenueCents: 1 })
        .shareCents,
    ).toBe(0);
    expect(
      founderReactivationRevShare({ founderSlot: 1, bookedRevenueCents: 3 })
        .shareCents,
    ).toBe(0);
    expect(
      founderReactivationRevShare({ founderSlot: 1, bookedRevenueCents: 4 })
        .shareCents,
    ).toBe(1);
    expect(
      founderReactivationRevShare({
        founderSlot: 2,
        bookedRevenueCents: 1_000_003,
      }).shareCents,
    ).toBe(250000);
    expect(
      founderReactivationRevShare({ founderSlot: 1, bookedRevenueCents: 0 })
        .shareCents,
    ).toBe(0);
  });

  it("slots 1 to 3 qualify; 0, 4, fractions and NaN do not", () => {
    for (const s of [1, 2, 3])
      expect(
        founderReactivationRevShare({ founderSlot: s, bookedRevenueCents: 100 })
          .draft,
      ).toBe(true);
    for (const s of [0, 4, -1, 1.5, Number.NaN])
      expect(
        () =>
          founderReactivationRevShare({
            founderSlot: s,
            bookedRevenueCents: 100,
          }),
        String(s),
      ).toThrow("first 3 founders");
  });

  it("invalid revenue and rate throw; rate bounds 0 and 10000 are accepted", () => {
    for (const r of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY])
      expect(
        () =>
          founderReactivationRevShare({
            founderSlot: 1,
            bookedRevenueCents: r,
          }),
        String(r),
      ).toThrow("Invalid booked revenue");
    for (const b of [-1, 10_001, 12.5, Number.NaN])
      expect(
        () =>
          founderReactivationRevShare({
            founderSlot: 1,
            bookedRevenueCents: 100,
            revShareBps: b,
          }),
        String(b),
      ).toThrow("Invalid rev-share");
    expect(
      founderReactivationRevShare({
        founderSlot: 1,
        bookedRevenueCents: 999,
        revShareBps: 0,
      }).shareCents,
    ).toBe(0);
    expect(
      founderReactivationRevShare({
        founderSlot: 1,
        bookedRevenueCents: 999,
        revShareBps: 10_000,
      }).shareCents,
    ).toBe(999);
  });

  it("large revenue stays exact below the safe-integer limit", () => {
    const r = founderReactivationRevShare({
      founderSlot: 1,
      bookedRevenueCents: 10_000_000_000_000,
    });
    expect(r.shareCents).toBe(2_500_000_000_000);
  });
});

describe("KOS-104 rounding and month boundaries", () => {
  it("founder and term discounts round half up to the cent (half-cent boundary)", () => {
    // 1 cent at 50% off is 0.5, which rounds up to 1.
    expect(applyFounderPercent(1, 50)).toBe(1);
    expect(applyFounderPercent(3, 50)).toBe(2);
    expect(applyFounderPercent(5, 30)).toBe(4); // 3.5 rounds up
    const t = priceTerm({
      setupCents: 3,
      monthlyCents: 5,
      founderPercent: 50,
      term: "6",
      termDiscount6Percent: 50,
      termDiscount12Percent: 0,
      goLiveDate: null,
    });
    expect([t.setupCents, t.monthlyBeforeTermCents, t.monthlyCents]).toEqual([
      2, 3, 2,
    ]);
  });

  it("a founder discount with a term discount compounds, it does not add (characterization)", () => {
    const t = priceTerm({
      setupCents: 100000,
      monthlyCents: 60000,
      founderPercent: 30,
      term: "12",
      termDiscount6Percent: 5,
      termDiscount12Percent: 10,
      goLiveDate: null,
    });
    expect([
      t.monthlyBeforeTermCents,
      t.monthlyCents,
      t.committedMonths,
    ]).toEqual([42000, 37800, 12]);
  });

  it("minimum term ends 90 days after go-live; month-end dates clamp", () => {
    expect(MINIMUM_TERM_DAYS).toBe(90);
    expect(addDays("2027-01-01", 90)).toBe("2027-04-01");
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29"); // leap year
    expect(addMonths("2027-08-31", 6)).toBe("2028-02-29");
    expect(addMonths("2027-03-15", 12)).toBe("2028-03-15");
    const t = priceTerm({
      setupCents: 1,
      monthlyCents: 1,
      founderPercent: null,
      term: "6",
      termDiscount6Percent: 0,
      termDiscount12Percent: 0,
      goLiveDate: "2027-08-31",
    });
    expect([t.minimumTermEnd, t.termEnd]).toEqual(["2027-11-29", "2028-02-29"]);
  });

  it("invalid dates throw", () => {
    for (const d of ["2027-02-30", "2027-13-01", "27-01-01", ""])
      expect(() => addDays(d, 1), d).toThrow("Invalid date");
  });

  it("characterization: no half-month or prorated first-month billing exists in these modules", () => {
    for (const f of [
      "agency/contract-terms.ts",
      "proposals/modes.ts",
      "proposals/lines.ts",
      "proposals/catalog-quote.ts",
    ]) {
      const code = readFileSync(join(__dirname, "../../src/server", f), "utf8");
      expect(code, f).not.toMatch(/prorat|half.?month|mid.?month/i);
    }
  });
});
