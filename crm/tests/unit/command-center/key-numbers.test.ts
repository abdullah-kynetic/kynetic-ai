import { describe, expect, it } from "vitest";
import { computeKeyNumbers } from "@/server/command-center/key-numbers";

// Thursday 2026-12-24, 10:00 in Chicago (16:00Z).
const now = new Date("2026-12-24T16:00:00Z");
const base = {
  now,
  leads: [],
  calls: [],
  meetings: [],
  won: [],
  billed: [],
  activeClients: 4,
};
const get = (n: ReturnType<typeof computeKeyNumbers>, key: string) =>
  n.find((x) => x.key === key)!;

describe("key numbers", () => {
  it("counts today, this week and this month, and compares with the whole previous period", () => {
    const nums = computeKeyNumbers({
      ...base,
      leads: [
        "2026-12-24T15:00:00Z", // today
        "2026-12-23T18:00:00Z", // yesterday, same week
        "2026-12-21T18:00:00Z", // Monday this week
        "2026-12-20T18:00:00Z", // Sunday, last week
        "2026-11-30T18:00:00Z", // last month
      ],
    });
    const leads = get(nums, "leadsAdded").periods;
    expect(leads.day).toEqual({ value: 1, previous: 1, change: 0 });
    expect(leads.week).toEqual({ value: 3, previous: 1, change: 2 });
    expect(leads.month.value).toBe(4);
    expect(leads.month.previous).toBe(1);
  });

  it("puts an event just after Chicago midnight in the new day, not the UTC one", () => {
    // 2026-12-25T05:59Z is Dec 24 23:59 in Chicago (today); 2026-12-24T05:59Z is Dec 23 (yesterday).
    const nums = computeKeyNumbers({
      ...base,
      calls: ["2026-12-25T05:59:00Z", "2026-12-24T05:59:00Z"],
    });
    const calls = get(nums, "callsMade").periods.day;
    expect(calls.value).toBe(1);
    expect(calls.previous).toBe(1);
  });

  it("counts signed contracts by their date", () => {
    const won = get(
      computeKeyNumbers({
        ...base,
        won: ["2026-12-24", "2026-12-22", "2026-12-01"],
      }),
      "dealsWon",
    );
    expect(won.periods.day.value).toBe(1);
    expect(won.periods.week.value).toBe(2);
    expect(won.periods.month.value).toBe(3);
  });

  it("sums retainers billed in cents per period", () => {
    const billed = get(
      computeKeyNumbers({
        ...base,
        billed: [
          { at: "2026-12-24T15:00:00Z", cents: 120_000 },
          { at: "2026-12-02T15:00:00Z", cents: 175_000 },
          { at: "2026-11-15T15:00:00Z", cents: 99_000 },
        ],
      }),
      "retainersBilled",
    );
    expect(billed.periods.day.value).toBe(120_000);
    expect(billed.periods.month.value).toBe(295_000);
    expect(billed.periods.month.previous).toBe(99_000);
    expect(billed.periods.month.change).toBe(196_000);
  });

  it('a real zero is 0, not "No data"', () => {
    const calls = get(computeKeyNumbers(base), "callsMade").periods.week;
    expect(calls.value).toBe(0);
  });

  it("retainers collected has no source: every period is null, never zero", () => {
    const c = get(computeKeyNumbers(base), "retainersCollected");
    expect(c.unit).toBe("cents");
    for (const k of ["day", "week", "month"] as const) {
      expect(c.periods[k]).toEqual({
        value: null,
        previous: null,
        change: null,
      });
    }
    expect(c.source).toMatch(/^No data/);
  });

  it("active clients is a current count with no change figure", () => {
    const a = get(computeKeyNumbers(base), "activeClients").periods;
    expect(a.month).toEqual({ value: 4, previous: null, change: null });
  });

  it('active clients is "No data" when it could not be read', () => {
    const a = get(
      computeKeyNumbers({ ...base, activeClients: null }),
      "activeClients",
    ).periods;
    expect(a.day.value).toBeNull();
  });

  it("week boundary: Sunday belongs to the week that started the Monday before", () => {
    const sunday = new Date("2026-12-27T20:00:00Z");
    const nums = computeKeyNumbers({
      ...base,
      now: sunday,
      meetings: ["2026-12-21T18:00:00Z", "2026-12-28T18:00:00Z"],
    });
    expect(get(nums, "meetingsBooked").periods.week.value).toBe(1);
  });
});
