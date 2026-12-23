import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  claimTerritory,
  distanceMiles,
  getTerritorySettings,
  listTerritories,
  releaseTerritory,
  ruleOnTerritory,
  saveTerritorySettings,
} from "@/server/territory";
import { createDb } from "@/server/db/client";
import type { Db } from "@/server/db/client";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { IDS, seedTwoTenants } from "../helpers/fixtures";

let t: TestDatabase;
let db: Db;
const admin = { userId: IDS.admin, role: "admin" as const };
const va = { userId: IDS.va, role: "va" as const };
const THIRD = "33333333-3333-4333-8333-333333333333";
const FOURTH = "44444444-4444-4444-8444-444444444444";

// Synthetic centers on one meridian: a north offset of d miles is d / 69.0934 degrees of latitude.
const BASE = { lat: 33, lng: -97 };
const north = (miles: number) => ({
  lat: BASE.lat + miles / 69.0934,
  lng: BASE.lng,
});
const NICHE = "remodeling";

beforeAll(async () => {
  t = await createTestDatabase({ jobs: false });
  await seedTwoTenants(t.admin);
  await t.admin`insert into tenants (id, slug, name, plan, timezone) values
    (${THIRD}, 'territory-third', 'Territory Third Co', 'value', 'America/Chicago'),
    (${FOURTH}, 'territory-fourth', 'Territory Fourth Co', 'value', 'America/Chicago')`;
  db = createDb(t.app);
});
afterAll(async () => {
  await t?.drop();
});

async function claim(
  tenantId: string,
  point: { lat: number; lng: number },
  niche = NICHE,
  ctx = admin,
) {
  return claimTerritory(
    ctx,
    { tenantId, niche, ...point, label: "Synthetic service area" },
    { db },
  );
}
async function reset() {
  await t.admin`delete from territories`;
}

describe("territory claims", () => {
  it("SPEC-T-01-A2 claims an area with no neighbor, and one well beyond radius plus margin", async () => {
    await reset();
    const first = await claim(IDS.tenantA, BASE);
    expect(first.outcome).toBe("claimed");
    const far = await claim(IDS.tenantB, north(120));
    expect(far.outcome).toBe("claimed");
    expect(distanceMiles(BASE, north(120))).toBeGreaterThan(65);
  });

  it("SPEC-T-01-A3 refuses a center inside radius minus margin and writes nothing; other niches do not conflict", async () => {
    await reset();
    await claim(IDS.tenantA, BASE);
    const r = await claim(IDS.tenantB, north(20));
    expect(r.outcome).toBe("conflict");
    expect(r.territoryId).toBeNull();
    expect(r.neighbors[0]!.tenant_id).toBe(IDS.tenantA);
    const rows = await t.admin`select count(*)::int as n from territories`;
    expect(rows[0]!.n).toBe(1);
    expect((await claim(IDS.tenantB, north(20), "windows")).outcome).toBe(
      "claimed",
    );
  });

  it("SPEC-T-01-A4 band: 54.9 conflict, 55.1 / 60 / 64.9 borderline, 65.1 clear", async () => {
    const cases: [number, string][] = [
      [54.9, "conflict"],
      [55.1, "borderline"],
      [60, "borderline"],
      [64.9, "borderline"],
      [65.1, "claimed"],
    ];
    for (const [miles, outcome] of cases) {
      await reset();
      await claim(IDS.tenantA, BASE);
      expect((await claim(IDS.tenantB, north(miles))).outcome).toBe(outcome);
    }
  });

  it("SPEC-T-01-A5 pending rows block others; only an admin rules; allow activates, refuse releases", async () => {
    await reset();
    await claim(IDS.tenantA, BASE);
    const border = await claim(IDS.tenantB, north(60));
    expect(border.outcome).toBe("borderline");
    // a pending claim blocks a third client near it
    expect((await claim(THIRD, north(60 + 10))).outcome).not.toBe("claimed");
    await expect(
      ruleOnTerritory(va, border.territoryId!, "allow", "ok", { db }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      ruleOnTerritory(admin, border.territoryId!, "maybe" as never, "x", {
        db,
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
    expect(
      await ruleOnTerritory(
        admin,
        border.territoryId!,
        "allow",
        "Different markets in practice",
        { db },
      ),
    ).toBe("active");
    await expect(
      ruleOnTerritory(admin, border.territoryId!, "allow", "again", { db }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await reset();
    await claim(IDS.tenantA, BASE);
    const b2 = await claim(IDS.tenantB, north(62));
    expect(
      await ruleOnTerritory(admin, b2.territoryId!, "refuse", "Too close", {
        db,
      }),
    ).toBe("released");
    expect((await claim(IDS.tenantB, north(120))).outcome).toBe("claimed");
    const audits =
      await t.admin`select count(*)::int as n from audit_log where action = 'territory.ruling'`;
    expect(audits[0]!.n).toBeGreaterThanOrEqual(2);
  });

  it("SPEC-T-01-A6 release on offboarding, churned stage and manual release reopens the area", async () => {
    await reset();
    await claim(IDS.tenantA, BASE);
    expect((await claim(IDS.tenantB, north(10))).outcome).toBe("conflict");
    await t.admin`update tenants set status = 'suspended', offboarded_at = now() where id = ${IDS.tenantA}`;
    const released =
      await t.admin`select status, release_reason from territories where tenant_id = ${IDS.tenantA}`;
    expect(released[0]).toMatchObject({
      status: "released",
      release_reason: "client_offboarded",
    });
    expect((await claim(IDS.tenantB, north(10))).outcome).toBe("claimed");

    await t.admin`update client_lifecycle set stage = 'churned' where tenant_id = ${IDS.tenantB}`;
    expect((await claim(THIRD, north(10))).outcome).toBe("claimed");

    expect(
      await releaseTerritory(admin, THIRD, "cancelled by client", { db }),
    ).toBe(1);
    await expect(
      releaseTerritory(va, FOURTH, "x", { db }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await claim(FOURTH, north(10))).outcome).toBe("claimed");
    await t.admin`update tenants set status = 'active', offboarded_at = null where id = ${IDS.tenantA}`;
  });

  it("SPEC-T-01-A7 one live territory per client per niche; bad niche and coordinates are refused", async () => {
    await reset();
    await claim(IDS.tenantA, BASE);
    await expect(claim(IDS.tenantA, north(200))).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await expect(claim(IDS.tenantB, { lat: 95, lng: 0 })).rejects.toMatchObject(
      { code: "VALIDATION_FAILED" },
    );
    await expect(claim(IDS.tenantB, north(200), "   ")).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
    await expect(
      claim("99999999-9999-4999-8999-999999999999", north(300)),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("SPEC-T-01-A8 settings are admin-only and change the outcome", async () => {
    await reset();
    expect(await getTerritorySettings(va, { db })).toEqual({
      radiusMiles: 60,
      borderlineMarginMiles: 5,
    });
    await expect(
      saveTerritorySettings(
        va,
        { radiusMiles: 30, borderlineMarginMiles: 2 },
        { db },
      ),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await claim(IDS.tenantA, BASE);
    await saveTerritorySettings(
      admin,
      { radiusMiles: 30, borderlineMarginMiles: 2 },
      { db },
    );
    expect((await claim(IDS.tenantB, north(40))).outcome).toBe("claimed");
    await saveTerritorySettings(
      admin,
      { radiusMiles: 60, borderlineMarginMiles: 5 },
      { db },
    );
    const list = await listTerritories(va, { db });
    expect(list.map((r) => r.tenantName).length).toBe(2);
  });

  it("SPEC-T-01-A9 the app role cannot read or write territories directly", async () => {
    await expect(t.app`select * from territories`).rejects.toThrow();
    await expect(t.app`delete from territories`).rejects.toThrow();
    await expect(
      t.app`update territory_settings set radius_miles = 1`,
    ).rejects.toThrow();
  });
});
