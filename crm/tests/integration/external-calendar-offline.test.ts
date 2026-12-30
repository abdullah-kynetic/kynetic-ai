import net from "node:net";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ProviderError } from "@/server/adapters/errors";
import { listServiceSlots } from "@/server/appointments/scheduling";
import { createDb, type Db } from "@/server/db/client";
import { resetEnvCacheForTests } from "@/server/env";
import {
  busyBlocksForResource,
  FakeExternalCalendarProvider,
  pullConnection,
  resolveExternalCalendarProvider,
  runCalendarPullSweep,
  saveCalendarConnection,
  type BusyEvent,
  type ExternalCalendarProvider,
} from "@/server/external-calendar";
import { stopJobs } from "@/server/jobs";
import { withTenant } from "@/server/tenancy";
import { IDS, seedTwoTenants } from "../helpers/fixtures";
import { createTestDatabase, type TestDatabase } from "../helpers/db";

// KOS-167: offline tests for external calendar busy-time reads (busy.ts, index.ts, types.ts).
// Every provider is an in-memory fake with synthetic events. Any outbound network call fails the test:
// fetch is replaced with a thrower and sockets may only reach localhost (the test Postgres).
let tdb: TestDatabase;
let appDb: Db;
let workerDb: Db;
const sys = (tenantId: string = IDS.tenantA) => ({
  tenantId,
  role: "system" as const,
});
const NOW = new Date("2030-03-01T00:00:00Z");
const TOKEN_A = "synthetic-token-tenant-a-not-real";
const TOKEN_B = "synthetic-token-tenant-b-not-real";

const networkAttempts: string[] = [];
const realConnect = net.Socket.prototype.connect;
const fetchSpy = vi.fn(async (input: unknown) => {
  networkAttempts.push(`fetch ${String(input)}`);
  throw new Error("offline test: fetch is not allowed");
});

type Tenant = { id: string; token: string; resource: string; service: string };
const tenantA: Tenant = {
  id: IDS.tenantA,
  token: TOKEN_A,
  resource: "",
  service: "",
};
const tenantB: Tenant = {
  id: IDS.tenantB,
  token: TOKEN_B,
  resource: "",
  service: "",
};
let n = 0;

beforeAll(async () => {
  // Network guard first, so nothing below can leave the machine.
  vi.stubGlobal("fetch", fetchSpy);
  net.Socket.prototype.connect = function (
    this: net.Socket,
    ...args: unknown[]
  ) {
    const a = args[0] as
      { host?: string; path?: string } | number | string | undefined;
    const host =
      typeof a === "object" && a ? (a.host ?? "localhost") : "localhost";
    const isPath =
      typeof a === "object" &&
      a !== null &&
      "path" in a &&
      a.path !== undefined;
    if (!isPath && !["localhost", "127.0.0.1", "::1"].includes(host)) {
      networkAttempts.push(`socket ${host}`);
      throw new Error(`offline test: socket to ${host} is not allowed`);
    }
    return (realConnect as (...x: unknown[]) => net.Socket).apply(this, args);
  } as typeof net.Socket.prototype.connect;

  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  const w = { open: "09:00", close: "17:00" };
  await tdb.admin`update tenants set business_hours = ${tdb.admin.json({ mon: [w] })}, timezone = 'UTC', status = 'active'`;
  appDb = createDb(tdb.app);
  workerDb = createDb(tdb.worker);
  Object.assign(process.env, {
    APP_BASE_URL: "http://localhost:3000",
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: "integration-only-secret-not-real-000000000000",
    APP_ENCRYPTION_KEY: "integration-only-encryption-key-not-real",
  });
  resetEnvCacheForTests();
  for (const t of [tenantA, tenantB]) {
    const [r] =
      await tdb.admin`insert into resources (tenant_id, name) values (${t.id}, 'kos167-staff') returning id`;
    t.resource = r!.id;
    // 60-minute visits on a 30-minute grid: a 10:00-11:00 busy block should hit 09:30, 10:00, 10:30.
    const [s] =
      await tdb.admin`insert into services (tenant_id, slug, name, duration_minutes, min_notice_minutes, slot_step_minutes)
      values (${t.id}, 'kos167-visit', 'Visit', 60, 0, 30) returning id`;
    t.service = s!.id;
    await tdb.admin`insert into service_resources (tenant_id, service_id, resource_id) values (${t.id}, ${s!.id}, ${t.resource})`;
  }
}, 120_000);

afterAll(async () => {
  net.Socket.prototype.connect = realConnect;
  vi.unstubAllGlobals();
  await stopJobs();
  await tdb?.drop();
});

beforeEach(async () => {
  await tdb.admin`delete from external_calendar_connections`;
  await tdb.admin`delete from tenant_secrets where provider = 'google_calendar'`;
  await tdb.admin`update tenants set timezone = 'UTC'`;
});
afterEach(() => {
  // The guard: no test may have tried to reach a non-local host.
  expect(networkAttempts).toEqual([]);
  expect(fetchSpy).not.toHaveBeenCalled();
});

async function connect(t: Tenant) {
  n += 1;
  const calendarId = `kos167-${n}@example.test`;
  const { id } = await saveCalendarConnection(
    t.id,
    {
      userId: t.id === IDS.tenantA ? IDS.ownerA : IDS.ownerB,
      resourceId: t.resource,
      calendarId,
      accountEmail: calendarId,
      token: t.token,
    },
    { db: workerDb },
  );
  return { id, calendarId };
}
const fake = (token: string) => {
  const f = new FakeExternalCalendarProvider();
  f.expectedToken = token;
  return f;
};
const pull = (
  t: Tenant,
  id: string,
  provider: ExternalCalendarProvider | null,
  now = NOW,
) => pullConnection(t.id, id, { provider, db: workerDb, now });
const slotStarts = async (t: Tenant, from: string, to: string, now = NOW) =>
  (
    await listServiceSlots(
      sys(t.id),
      { serviceId: t.service, from: new Date(from), to: new Date(to) },
      { db: appDb, now },
    )
  ).map((s) => s.startsAt.toISOString().slice(0, 16) + "Z");
const ev = (
  id: string,
  s: string,
  e: string,
  extra: Partial<BusyEvent> = {},
): BusyEvent => ({
  externalEventId: id,
  transparency: "opaque",
  cancelled: false,
  startsAt: new Date(s),
  endsAt: new Date(e),
  ...extra,
});
const connectionStatus = async (id: string) =>
  (
    await tdb.admin`select status, last_error from external_calendar_connections where id = ${id}`
  )[0]!;

describe("KOS-167 busy slot overlap", () => {
  it("a 10:00-11:00 busy period blocks overlapping slots and leaves adjacent free slots open", async () => {
    const day = ["2030-03-04T00:00:00Z", "2030-03-05T00:00:00Z"] as const;
    const before = await slotStarts(tenantA, ...day);
    expect(before).toContain("2030-03-04T09:00Z");

    const { id, calendarId } = await connect(tenantA);
    const cal = fake(TOKEN_A);
    cal.add(
      calendarId,
      ev("busy-1", "2030-03-04T10:00:00Z", "2030-03-04T11:00:00Z"),
    );
    expect(await pull(tenantA, id, cal)).toEqual({
      status: "synced",
      blocks: 1,
      changed: true,
    });

    const after = await slotStarts(tenantA, ...day);
    // 09:30-10:30, 10:00-11:00 and 10:30-11:30 overlap the busy period.
    for (const blocked of ["09:30", "10:00", "10:30"])
      expect(after).not.toContain(`2030-03-04T${blocked}Z`);
    // 09:00-10:00 ends exactly when busy starts; 11:00-12:00 starts exactly when it ends.
    expect(after).toContain("2030-03-04T09:00Z");
    expect(after).toContain("2030-03-04T11:00Z");
    expect(before.filter((s) => !after.includes(s))).toEqual([
      "2030-03-04T09:30Z",
      "2030-03-04T10:00Z",
      "2030-03-04T10:30Z",
    ]);
  });

  it("busyBlocksForResource treats windows as half-open: touching blocks are not returned", async () => {
    const { id, calendarId } = await connect(tenantA);
    const cal = fake(TOKEN_A);
    cal.add(
      calendarId,
      ev("b", "2030-03-04T10:00:00Z", "2030-03-04T11:00:00Z"),
    );
    await pull(tenantA, id, cal);
    const q = (from: string, to: string) =>
      withTenant(
        sys(),
        (tx) =>
          busyBlocksForResource(tx, tenantA.resource, {
            from: new Date(from),
            to: new Date(to),
          }),
        { db: appDb },
      );
    expect(await q("2030-03-04T09:00:00Z", "2030-03-04T10:00:00Z")).toEqual([]); // window ends at block start
    expect(await q("2030-03-04T11:00:00Z", "2030-03-04T12:00:00Z")).toEqual([]); // window starts at block end
    expect(
      await q("2030-03-04T09:00:00Z", "2030-03-04T10:00:01Z"),
    ).toHaveLength(1);
    expect(
      await q("2030-03-04T10:59:59Z", "2030-03-04T12:00:00Z"),
    ).toHaveLength(1);
    const [b] = await q("2030-03-04T00:00:00Z", "2030-03-05T00:00:00Z");
    expect(b).toEqual({
      blocksFrom: new Date("2030-03-04T10:00:00Z"),
      blocksUntil: new Date("2030-03-04T11:00:00Z"),
    });
  });

  it("ignores transparent, cancelled, zero-length and inverted events; de-duplicates by event id", async () => {
    const { id, calendarId } = await connect(tenantA);
    const cal = fake(TOKEN_A);
    cal.add(
      calendarId,
      ev("free", "2030-03-04T09:00:00Z", "2030-03-04T10:00:00Z", {
        transparency: "transparent",
      }),
    );
    cal.add(
      calendarId,
      ev("gone", "2030-03-04T12:00:00Z", "2030-03-04T13:00:00Z", {
        cancelled: true,
      }),
    );
    cal.add(
      calendarId,
      ev("zero", "2030-03-04T14:00:00Z", "2030-03-04T14:00:00Z"),
    );
    cal.add(
      calendarId,
      ev("neg", "2030-03-04T16:00:00Z", "2030-03-04T15:00:00Z"),
    );
    cal.add(
      calendarId,
      ev("dup", "2030-03-04T10:00:00Z", "2030-03-04T11:00:00Z"),
    );
    cal.add(
      calendarId,
      ev("dup", "2030-03-04T10:00:00Z", "2030-03-04T11:00:00Z"),
    );
    expect(await pull(tenantA, id, cal)).toMatchObject({
      status: "synced",
      blocks: 1,
    });
    // A second identical pull changes nothing and is idempotent.
    expect(await pull(tenantA, id, cal)).toEqual({
      status: "synced",
      blocks: 1,
      changed: false,
    });
    // Moving the event updates the block in place; deleting it frees the time.
    cal.events.set(calendarId, [
      ev("dup", "2030-03-04T13:00:00Z", "2030-03-04T14:00:00Z"),
    ]);
    expect(await pull(tenantA, id, cal)).toMatchObject({
      blocks: 1,
      changed: true,
    });
    const day = ["2030-03-04T00:00:00Z", "2030-03-05T00:00:00Z"] as const;
    expect(await slotStarts(tenantA, ...day)).toContain("2030-03-04T10:00Z");
    cal.events.set(calendarId, []);
    expect(await pull(tenantA, id, cal)).toEqual({
      status: "synced",
      blocks: 0,
      changed: true,
    });
  });
});

describe("KOS-167 time zones and daylight saving", () => {
  // Tenant hours are Monday 09:00-17:00 local. A synthetic busy period 10:00-11:00 LOCAL is given in UTC.
  const cases = [
    {
      name: "America/Los_Angeles Monday in PST (UTC-8)",
      tz: "America/Los_Angeles",
      day: "2030-03-04",
      open: "17:00",
      busy: ["18:00", "19:00"],
    },
    {
      name: "America/Los_Angeles Monday after spring-forward, PDT (UTC-7)",
      tz: "America/Los_Angeles",
      day: "2030-03-11",
      open: "16:00",
      busy: ["17:00", "18:00"],
    },
    {
      name: "America/Los_Angeles Monday before fall-back, PDT (UTC-7)",
      tz: "America/Los_Angeles",
      day: "2030-10-28",
      open: "16:00",
      busy: ["17:00", "18:00"],
    },
    {
      name: "America/Los_Angeles Monday after fall-back, PST (UTC-8)",
      tz: "America/Los_Angeles",
      day: "2030-11-04",
      open: "17:00",
      busy: ["18:00", "19:00"],
    },
    {
      name: "Asia/Kolkata (UTC+5:30, no DST)",
      tz: "Asia/Kolkata",
      day: "2030-03-04",
      open: "03:30",
      busy: ["04:30", "05:30"],
      prevDay: true,
    },
  ] as const;

  it.each(cases)(
    "$name: busy 10:00-11:00 local blocks exactly the overlapping local slots",
    async (c) => {
      await tdb.admin`update tenants set timezone = ${c.tz}`;
      const { id, calendarId } = await connect(tenantA);
      const cal = fake(TOKEN_A);
      const date = c.day;
      cal.add(
        calendarId,
        ev("tz", `${date}T${c.busy[0]}:00Z`, `${date}T${c.busy[1]}:00Z`),
      );
      // Window wide enough to hold the whole local Monday.
      const from = new Date(`${date}T00:00:00Z`).getTime() - 12 * 3600_000;
      const to = from + 48 * 3600_000;
      const win = [
        new Date(from).toISOString(),
        new Date(to).toISOString(),
      ] as const;
      // "Now" is 3 days before the day, so the booking horizon never hides the slots under test.
      const now = new Date(Date.parse(`${date}T00:00:00Z`) - 3 * 86_400_000);
      const before = await slotStarts(tenantA, ...win, now);
      await pull(tenantA, id, cal, now);
      const after = await slotStarts(tenantA, ...win, now);
      const removed = before.filter((s) => !after.includes(s));
      const start = Date.parse(`${date}T${c.busy[0]}:00Z`);
      const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16) + "Z";
      expect(removed).toEqual([
        iso(start - 30 * 60_000),
        iso(start),
        iso(start + 30 * 60_000),
      ]);
      // Adjacent slots (ending at busy start / starting at busy end) stay available.
      expect(after).toContain(iso(start - 60 * 60_000));
      expect(after).toContain(iso(start + 60 * 60_000));
      // The first slot of the local business day is where the tz offset says it is.
      expect(before[0]).toBe(`${date}T${c.open}Z`);
    },
  );

  it("the same UTC busy period blocks different local wall-clock times either side of spring-forward", async () => {
    await tdb.admin`update tenants set timezone = 'America/Los_Angeles'`;
    const { id, calendarId } = await connect(tenantA);
    const cal = fake(TOKEN_A);
    // 18:00-19:00Z is 10:00 local on Mar 4 (PST) but 11:00 local on Mar 11 (PDT).
    for (const d of ["2030-03-04", "2030-03-11"])
      cal.add(calendarId, ev(`dst-${d}`, `${d}T18:00:00Z`, `${d}T19:00:00Z`));
    await pull(tenantA, id, cal);
    const pst = await slotStarts(
      tenantA,
      "2030-03-04T08:00:00Z",
      "2030-03-05T08:00:00Z",
    );
    const pdt = await slotStarts(
      tenantA,
      "2030-03-11T07:00:00Z",
      "2030-03-12T07:00:00Z",
    );
    expect(pst).not.toContain("2030-03-04T18:00Z");
    expect(pst).toContain("2030-03-04T17:00Z"); // 09:00 PST
    expect(pdt).not.toContain("2030-03-11T18:00Z");
    expect(pdt).toContain("2030-03-11T16:00Z"); // 09:00 PDT, now free: busy hits 11:00 PDT instead
    expect(pdt).toContain("2030-03-11T17:00Z");
  });

  it("a busy block that spans the spring-forward night is stored and returned as exact instants", async () => {
    const { id, calendarId } = await connect(tenantA);
    const cal = fake(TOKEN_A);
    // Sat 2030-03-09 22:00 PST to Sun 2030-03-10 08:00 PDT = 06:00Z to 15:00Z.
    cal.add(
      calendarId,
      ev("night", "2030-03-10T06:00:00Z", "2030-03-10T15:00:00Z"),
    );
    await pull(tenantA, id, cal);
    const rows = await withTenant(
      sys(),
      (tx) =>
        busyBlocksForResource(tx, tenantA.resource, {
          from: new Date("2030-03-10T00:00:00Z"),
          to: new Date("2030-03-11T00:00:00Z"),
        }),
      { db: appDb },
    );
    expect(rows).toEqual([
      {
        blocksFrom: new Date("2030-03-10T06:00:00Z"),
        blocksUntil: new Date("2030-03-10T15:00:00Z"),
      },
    ]);
  });
});

describe("KOS-167 provider failures", () => {
  const day = ["2030-03-04T00:00:00Z", "2030-03-05T00:00:00Z"] as const;

  it("a non-401 permanent error sets status error, notifies once, and stops old busy blocks from blocking", async () => {
    const { id, calendarId } = await connect(tenantA);
    const cal = fake(TOKEN_A);
    cal.add(
      calendarId,
      ev("e", "2030-03-04T10:00:00Z", "2030-03-04T11:00:00Z"),
    );
    await pull(tenantA, id, cal);
    expect(await slotStarts(tenantA, ...day)).not.toContain(
      "2030-03-04T10:00Z",
    );

    cal.failWith = new ProviderError(
      "permanent",
      "not_found",
      `Calendar gone ${TOKEN_A}`,
    );
    const r = await pull(tenantA, id, cal);
    expect(r).toEqual({ status: "error", code: "permanent:not_found" });
    const row = await connectionStatus(id);
    expect(row).toMatchObject({
      status: "error",
      last_error: "permanent:not_found",
    });
    expect(row.last_error).not.toContain(TOKEN_A);
    const notes =
      await tdb.admin`select title from notifications where tenant_id = ${IDS.tenantA} and title = 'Google Calendar stopped syncing'`;
    expect(notes).toHaveLength(1);
    // Skipped from now on, no second notice, and stale busy time no longer blocks.
    expect(await pull(tenantA, id, cal)).toEqual({
      status: "skipped",
      reason: "not_active",
    });
    expect(
      await tdb.admin`select title from notifications where tenant_id = ${IDS.tenantA} and title = 'Google Calendar stopped syncing'`,
    ).toHaveLength(1);
    expect(await slotStarts(tenantA, ...day)).toContain("2030-03-04T10:00Z");
  });

  it("a config-kind error is handled like a permanent error (status error, not thrown)", async () => {
    const { id } = await connect(tenantA);
    const cal = fake(TOKEN_A);
    cal.failWith = new ProviderError(
      "config",
      "missing_client_id",
      "not configured",
    );
    expect(await pull(tenantA, id, cal)).toEqual({
      status: "error",
      code: "config:missing_client_id",
    });
  });

  it("a transient error keeps previously pulled busy blocks in force and the connection active", async () => {
    const { id, calendarId } = await connect(tenantA);
    const cal = fake(TOKEN_A);
    cal.add(
      calendarId,
      ev("e", "2030-03-04T10:00:00Z", "2030-03-04T11:00:00Z"),
    );
    await pull(tenantA, id, cal);
    cal.failWith = new ProviderError("transient", "unavailable", "try later");
    await expect(pull(tenantA, id, cal)).rejects.toThrow("try later");
    expect((await connectionStatus(id)).status).toBe("active");
    expect(await slotStarts(tenantA, ...day)).not.toContain(
      "2030-03-04T10:00Z",
    );
  });

  it("an unexpected non-ProviderError is rethrown and leaves the connection untouched", async () => {
    const { id } = await connect(tenantA);
    const boom: ExternalCalendarProvider = {
      id: "fake",
      listBusy: async () => {
        throw new TypeError("socket hang up");
      },
    };
    await expect(pull(tenantA, id, boom)).rejects.toThrow("socket hang up");
    expect((await connectionStatus(id)).status).toBe("active");
  });

  it("a wrong token is answered 401 by the fake and moves the connection to needs_reauth", async () => {
    const { id } = await connect(tenantA);
    expect(await pull(tenantA, id, fake("some-other-token"))).toEqual({
      status: "needs_reauth",
    });
    expect((await connectionStatus(id)).status).toBe("needs_reauth");
  });

  it("a connection whose stored token is missing goes to needs_reauth without calling the provider", async () => {
    const { id } = await connect(tenantA);
    await tdb.admin`delete from tenant_secrets where provider = 'google_calendar'`;
    const cal = fake(TOKEN_A);
    expect(await pull(tenantA, id, cal)).toEqual({ status: "needs_reauth" });
    expect(cal.calls).toHaveLength(0);
    expect((await connectionStatus(id)).last_error).toBe("missing_token");
  });

  it("no provider and unknown connection ids are skipped without error", async () => {
    const { id } = await connect(tenantA);
    expect(await pull(tenantA, id, null)).toEqual({
      status: "skipped",
      reason: "no_provider",
    });
    expect(
      await pull(
        tenantA,
        "99999999-9999-4999-8999-999999999999",
        fake(TOKEN_A),
      ),
    ).toEqual({
      status: "skipped",
      reason: "not_found",
    });
    expect(
      await runCalendarPullSweep({ provider: null, db: workerDb }),
    ).toEqual({ pulled: 0, failed: 0 });
  });

  it("resolveExternalCalendarProvider returns a provider only when live mode and the flag are both on", () => {
    const p = new FakeExternalCalendarProvider();
    const make = () => p;
    expect(
      resolveExternalCalendarProvider(
        { PROVIDER_MODE: "stub", GOOGLE_CALENDAR_SYNC_ENABLED: true },
        make,
      ),
    ).toBeNull();
    expect(
      resolveExternalCalendarProvider(
        { PROVIDER_MODE: "live", GOOGLE_CALENDAR_SYNC_ENABLED: false },
        make,
      ),
    ).toBeNull();
    expect(
      resolveExternalCalendarProvider(
        { PROVIDER_MODE: "live", GOOGLE_CALENDAR_SYNC_ENABLED: true },
        make,
      ),
    ).toBe(p);
    // Default factory (no Google adapter yet) gives null even with everything on.
    expect(
      resolveExternalCalendarProvider({
        PROVIDER_MODE: "live",
        GOOGLE_CALENDAR_SYNC_ENABLED: true,
      }),
    ).toBeNull();
  });

  it("the fake provider honours its own contract (window filter, call log without tokens)", async () => {
    const cal = fake(TOKEN_A);
    cal.add(
      "c@example.test",
      ev("in", "2030-03-04T10:00:00Z", "2030-03-04T11:00:00Z"),
    );
    cal.add(
      "c@example.test",
      ev("out", "2030-03-05T10:00:00Z", "2030-03-05T11:00:00Z"),
    );
    const from = new Date("2030-03-04T00:00:00Z");
    const to = new Date("2030-03-05T00:00:00Z");
    const got = await cal.listBusy({
      calendarId: "c@example.test",
      token: TOKEN_A,
      from,
      to,
    });
    expect(got.map((e) => e.externalEventId)).toEqual(["in"]);
    expect(got[0]).toMatchObject({ transparency: "opaque", cancelled: false });
    expect(
      await cal.listBusy({
        calendarId: "none@example.test",
        token: TOKEN_A,
        from,
        to,
      }),
    ).toEqual([]);
    await expect(
      cal.listBusy({ calendarId: "c@example.test", token: "bad", from, to }),
    ).rejects.toMatchObject({
      kind: "permanent",
      code: "unauthorized",
    });
    expect(JSON.stringify(cal.calls)).not.toContain(TOKEN_A);
    expect(cal.calls.map((c) => c.tokenMatched)).toEqual([true, true, false]);
  });

  it("a sweep keeps going when one connection fails and counts it", async () => {
    const a1 = await connect(tenantA);
    const a2 = await connect(tenantA);
    const cal = fake(TOKEN_A);
    const real = cal.listBusy.bind(cal);
    cal.listBusy = async (i) => {
      if (i.calendarId === a1.calendarId)
        throw new ProviderError("transient", "rate_limited", "slow");
      return real(i);
    };
    cal.add(
      a2.calendarId,
      ev("ok", "2030-03-04T10:00:00Z", "2030-03-04T11:00:00Z"),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await runCalendarPullSweep({
      provider: cal,
      db: workerDb,
      now: NOW,
      tenantIds: [IDS.tenantA],
    });
    expect(r).toEqual({ pulled: 1, failed: 1 });
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TOKEN_A);
    warn.mockRestore();
    expect(
      await slotStarts(tenantA, "2030-03-04T00:00:00Z", "2030-03-05T00:00:00Z"),
    ).not.toContain("2030-03-04T10:00Z");
  });
});

describe("KOS-167 two synthetic tenants", () => {
  const day = ["2030-03-04T00:00:00Z", "2030-03-05T00:00:00Z"] as const;

  it("identical busy times in tenant B do not change tenant A slots, and vice versa", async () => {
    const a = await connect(tenantA);
    const b = await connect(tenantB);
    const calA = fake(TOKEN_A);
    const calB = fake(TOKEN_B);
    calB.add(
      b.calendarId,
      ev("b-only", "2030-03-04T14:00:00Z", "2030-03-04T15:00:00Z"),
    );
    const aBefore = await slotStarts(tenantA, ...day);
    await pull(tenantB, b.id, calB);
    expect(await slotStarts(tenantA, ...day)).toEqual(aBefore);
    expect(await slotStarts(tenantB, ...day)).not.toContain(
      "2030-03-04T14:00Z",
    );

    calA.add(
      a.calendarId,
      ev("a-only", "2030-03-04T10:00:00Z", "2030-03-04T11:00:00Z"),
    );
    await pull(tenantA, a.id, calA);
    expect(await slotStarts(tenantA, ...day)).not.toContain(
      "2030-03-04T10:00Z",
    );
    expect(await slotStarts(tenantB, ...day)).toContain("2030-03-04T10:00Z");
    expect(await slotStarts(tenantA, ...day)).toContain("2030-03-04T14:00Z");
  });

  it("tenant B's context cannot read tenant A's busy blocks, even by asking for A's resource id", async () => {
    const a = await connect(tenantA);
    const calA = fake(TOKEN_A);
    calA.add(
      a.calendarId,
      ev("a", "2030-03-04T10:00:00Z", "2030-03-04T11:00:00Z"),
    );
    await pull(tenantA, a.id, calA);
    const win = { from: new Date(day[0]), to: new Date(day[1]) };
    const asB = await withTenant(
      sys(IDS.tenantB),
      (tx) => busyBlocksForResource(tx, tenantA.resource, win),
      { db: appDb },
    );
    const asA = await withTenant(
      sys(IDS.tenantA),
      (tx) => busyBlocksForResource(tx, tenantA.resource, win),
      { db: appDb },
    );
    expect(asB).toEqual([]);
    expect(asA).toHaveLength(1);
  });

  it("a sweep over both tenants uses each connection's own token and one tenant failing does not affect the other", async () => {
    const a = await connect(tenantA);
    const b = await connect(tenantB);
    const seen: { calendarId: string; token: string }[] = [];
    const provider: ExternalCalendarProvider = {
      id: "fake",
      listBusy: async (i) => {
        seen.push({ calendarId: i.calendarId, token: i.token });
        if (i.calendarId === a.calendarId)
          throw new ProviderError("permanent", "unauthorized", "revoked");
        return [ev("b", "2030-03-04T14:00:00Z", "2030-03-04T15:00:00Z")];
      },
    };
    const r = await runCalendarPullSweep({
      provider,
      db: workerDb,
      now: NOW,
      tenantIds: [IDS.tenantA, IDS.tenantB],
    });
    expect(r).toEqual({ pulled: 2, failed: 0 });
    expect(seen).toContainEqual({ calendarId: a.calendarId, token: TOKEN_A });
    expect(seen).toContainEqual({ calendarId: b.calendarId, token: TOKEN_B });
    expect(seen.find((s) => s.calendarId === a.calendarId)!.token).not.toBe(
      TOKEN_B,
    );
    expect((await connectionStatus(a.id)).status).toBe("needs_reauth");
    expect((await connectionStatus(b.id)).status).toBe("active");
    expect(await slotStarts(tenantB, ...day)).not.toContain(
      "2030-03-04T14:00Z",
    );
    const notesB =
      await tdb.admin`select 1 from notifications where tenant_id = ${IDS.tenantB} and title like 'Sign in to Google%'`;
    expect(notesB).toHaveLength(0);
  });

  it("a sweep limited to one tenant never calls the provider for the other tenant", async () => {
    await connect(tenantA);
    const b = await connect(tenantB);
    const cal = fake(TOKEN_B);
    await runCalendarPullSweep({
      provider: cal,
      db: workerDb,
      now: NOW,
      tenantIds: [IDS.tenantB],
    });
    expect(cal.calls.map((c) => c.calendarId)).toEqual([b.calendarId]);
  });
});
