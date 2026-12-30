import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, type Db } from "@/server/db/client";
import { stopJobs } from "@/server/jobs";
import { withTenant } from "@/server/tenancy";
import { ValidationError } from "@/server/errors";
import {
  bookingNumbers,
  bookingReport,
  parseBookingQuery,
  type BookingQuery,
} from "@/server/booking-analytics";
import { IDS, seedTwoTenants } from "../helpers/fixtures";
import { createTestDatabase, type TestDatabase } from "../helpers/db";

// KOS-164: offline tests for booking analytics. Synthetic data dated 2032, so nothing else in the
// shared fixtures collides. Tenant A is America/Los_Angeles (UTC-8 in January). A fetch guard
// fails the test on any unmocked network call.

let tdb: TestDatabase;
let db: Db;
let service: string;
let slot = 0;
let leads = 0;
const sys = (tenantId: string) => ({ tenantId, role: "system" as const });
const JAN: BookingQuery = {
  from: "2032-01-01",
  to: "2032-01-31",
  groupBy: "source",
};
const report = (
  q: Partial<BookingQuery> = {},
  tenantId: string = IDS.tenantA,
  opts: { timezone?: string } = {},
) =>
  withTenant(sys(tenantId), (tx) => bookingReport(tx, { ...JAN, ...q }, opts), {
    db,
  });

async function lead(source: string, createdAt: string) {
  const phone = `+15555559${String(leads++).padStart(3, "0")}`;
  const [c] =
    await tdb.admin`insert into contacts (tenant_id, first_name, source, phones, emails, created_at)
    values (${IDS.tenantA}, 'Kos164 lead', ${source}, ${[phone]}, ${[]}, ${createdAt}) returning id`;
  return c!.id as string;
}
async function appointment(
  contactId: string | null,
  status: string,
  endsAt: Date,
) {
  slot += 1;
  // One resource per row: appointments_no_overlap forbids overlapping rows on one resource.
  const [res] = await tdb.admin`insert into resources (tenant_id, name)
    values (${IDS.tenantA}, ${"Kos164 crew " + slot}) returning id`;
  const resourceId = res!.id as string;
  const startsAt = new Date(endsAt.getTime() - 1_800_000);
  await tdb.admin`insert into appointments (tenant_id, resource_id, service_id, contact_id, starts_at, ends_at,
      booked_by, status, created_at, updated_at)
    values (${IDS.tenantA}, ${resourceId}, ${service}, ${contactId}, ${startsAt}, ${endsAt},
      'user', ${status}, '2031-12-30T00:00:00Z', '2031-12-30T00:00:00Z')`;
}

beforeAll(async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("unmocked network call");
    }),
  );
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
  [{ id: service }] =
    (await tdb.admin`insert into services (tenant_id, slug, name, duration_minutes,
      min_notice_minutes, slot_step_minutes)
    values (${IDS.tenantA}, 'kos164-visit', 'Kos164 visit', 30, 0, 30) returning id`) as unknown as [
      { id: string },
    ];
  // 4 completed bookings and 1 cancellation, all ending mid-January 2032 (local).
  const ids: string[] = [];
  for (let i = 0; i < 5; i++)
    ids.push(await lead("web", `2032-01-0${i + 2}T18:00:00Z`));
  for (let i = 0; i < 4; i++)
    await appointment(
      ids[i]!,
      "completed",
      new Date(Date.UTC(2032, 0, 10 + i, 18)),
    );
  await appointment(ids[4]!, "cancelled", new Date(Date.UTC(2032, 0, 15, 18)));
  // Date boundary rows, tenant LA = UTC-8. Last local second of Jan 31 is 2032-02-01T07:59:59Z.
  await appointment(null, "completed", new Date("2032-02-01T07:59:59Z")); // in
  await appointment(null, "completed", new Date("2032-02-01T08:00:00Z")); // out (Feb 1 local)
  await appointment(null, "completed", new Date("2032-01-01T07:59:59Z")); // out (Dec 31 local)
  await appointment(null, "completed", new Date("2032-01-01T08:00:00Z")); // in (Jan 1 local 00:00)
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await stopJobs();
  await tdb?.drop();
});

describe("KOS-164 booking analytics", () => {
  it("4 completed bookings and 1 cancellation give the documented metrics", async () => {
    const r = await report();
    const web = r.rows.find((x) => x.key === "web")!;
    // appointments/noShows follow the documented rule: only completed and no_show count, so the
    // cancellation is excluded (4, not 5).
    expect(web).toMatchObject({ contacts: 5, appointments: 4, noShows: 0 });
    expect(web.noShowRate).toBeNull(); // 4 appointments is under MIN_SAMPLE (5), so no percentage
    expect(web.smallSample).toBe(false);
    // PINNED DEFECT (see review doc D-1): `booked` means "any appointment created within 30 days",
    // so the cancelled booking still counts: 5/5 = 100%, not 4/5 = 80%. If this is fixed to
    // exclude cancelled, change both numbers.
    expect(web).toMatchObject({ booked: 5, bookedRate: 100 });
    expect(web.ttfcMedianSec).toBeNull();
    expect(r.total.contacts).toBe(5);
    expect(r.timezone).toBe("America/Los_Angeles");
  });

  it("cancelled appointments are not counted in any appointment total", async () => {
    const r = await report({ groupBy: "service" });
    // 4 + 2 boundary-in rows with null contact; cancelled one excluded.
    expect(r.total.appointments).toBe(6);
  });

  it("an empty date range returns zero counts and null rates, not an error", async () => {
    const r = await report({ from: "2040-01-01", to: "2040-01-31" });
    expect(r.rows).toEqual([]);
    expect(r.total).toMatchObject({
      contacts: 0,
      booked: 0,
      appointments: 0,
      noShows: 0,
      bookedRate: null,
      noShowRate: null,
      ttfcMedianSec: null,
      ttfcP90Sec: null,
    });
  });

  it("date boundaries: the range is inclusive of both local dates, half-open in UTC", async () => {
    const r = await report({ groupBy: "service" });
    // 4 booked + 2 boundary rows in range = 6; the two out-of-range rows are excluded.
    expect(r.total.appointments).toBe(6);
    const single = await report({
      from: "2032-02-01",
      to: "2032-02-01",
      groupBy: "service",
    });
    expect(single.total.appointments).toBe(1); // 08:00:00Z is local midnight Feb 1
    const dec31 = await report({
      from: "2031-12-31",
      to: "2031-12-31",
      groupBy: "service",
    });
    expect(dec31.total.appointments).toBe(1); // 07:59:59Z is Dec 31 23:59:59 local
  });

  it("time zones: the same instants group differently under an explicit UTC override", async () => {
    const utc = await report({ groupBy: "service" }, IDS.tenantA, {
      timezone: "UTC",
    });
    expect(utc.timezone).toBe("UTC");
    // In UTC the four boundary rows fall on Jan 1 00:00 (in), Jan 1 07:59 (in), Feb 1 07:59/08:00 (out).
    expect(utc.total.appointments).toBe(4 + 2);
    const bogus = await report({}, IDS.tenantA, { timezone: "Not/AZone" });
    expect(bogus.timezone).toBe("America/Los_Angeles"); // invalid override falls back to tenant zone
  });

  it("another tenant sees none of tenant A rows, and the report is aggregate-only", async () => {
    const b = await report({}, IDS.tenantB);
    expect(b.total).toMatchObject({ contacts: 0, appointments: 0 });
    expect(JSON.stringify(await report())).not.toMatch(/Kos164 lead|\+1555555/);
  });

  it("bookingNumbers is tenant scoped and rejects reversed and over-long ranges", async () => {
    const from = new Date("2032-01-01T08:00:00Z");
    const to = new Date("2032-02-01T08:00:00Z");
    const a = await withTenant(
      sys(IDS.tenantA),
      (tx) => bookingNumbers(tx, from, to),
      { db },
    );
    expect(a.appointments).toBe(6);
    expect(a.rows.find((r) => r.source === "web")).toMatchObject({
      contacts: 5,
      booked: 5,
    }); // cancelled counts as booked, see D-1
    const b = await withTenant(
      sys(IDS.tenantB),
      (tx) => bookingNumbers(tx, from, to),
      { db },
    );
    expect(b.appointments).toBe(0);
    expect(b.rows).toEqual([]);
    await expect(
      withTenant(sys(IDS.tenantA), (tx) => bookingNumbers(tx, from, from), {
        db,
      }),
    ).rejects.toThrow("invalid range");
    await expect(
      withTenant(
        sys(IDS.tenantA),
        (tx) =>
          bookingNumbers(tx, new Date("2030-01-01Z"), new Date("2031-01-03Z")),
        { db },
      ),
    ).rejects.toThrow("invalid range");
  });

  it("no network call was attempted", () => {
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });
});

describe("KOS-164 parseBookingQuery", () => {
  const p = (s: string) => parseBookingQuery(new URLSearchParams(s));
  it("defaults groupBy to source and accepts a valid range", () => {
    expect(p("from=2032-01-01&to=2032-01-31")).toEqual({ ...JAN });
  });
  it("accepts exactly 366 days and refuses 367", () => {
    expect(() => p("from=2032-01-01&to=2032-12-31")).not.toThrow(); // 2032 is a leap year: 366 days
    expect(() => p("from=2032-01-01&to=2033-01-01")).toThrow(ValidationError);
  });
  it.each([
    "from=2032-02-30&to=2032-03-01",
    "from=2032-01-31&to=2032-01-01",
    "from=&to=",
    "from=abc&to=2032-01-01",
    "from=2032-01-01&to=2032-01-31&groupBy=contact",
  ])("rejects %s", (q) => {
    expect(() => p(q)).toThrow(ValidationError);
  });
});
