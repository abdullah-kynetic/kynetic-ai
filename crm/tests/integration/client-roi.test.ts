import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saveAuditInputs } from "@/server/agency/audit-inputs";
import { createCatalogItem } from "@/server/agency/pricing";
import { createAgencyProspect } from "@/server/agency/prospects";
import {
  ESTIMATE_LINE,
  getClientRoi,
  setClientRoiSource,
} from "@/server/agency/client-roi";
import { setSystemPaused } from "@/server/admin/client-phases";
import { agencyAdmin, setupAgency } from "../helpers/agency";
import { IDS } from "../helpers/fixtures";
import type { Db } from "@/server/db/client";

// SPEC-PR-20. Synthetic data only.
let agency: Awaited<ReturnType<typeof setupAgency>>;
let db: Db;
const admin = { userId: IDS.admin, role: "admin" as const };
const va = { userId: IDS.va, role: "va" as const };
const tenant = IDS.tenantA;
const audit = {
  newLeadsPerMonth: 30,
  leadToJobRatePct: 25,
  missedCallsPerMonth: 12,
  quotesPerMonth: 10,
  quoteCloseRatePct: 35,
  pastContacts: 800,
  avgJobRevenueDollars: 25000,
  locations: 1,
  founder: false,
};
const items = [
  ["quote_followup", 2000, 400],
  ["reactivation", 1500, 300],
  ["review_requests", 1000, 200],
] as const;
let prospectId: string;

beforeAll(async () => {
  agency = await setupAgency();
  db = agency.db;
  for (const [i, [key, setup, monthly]] of items.entries())
    await createCatalogItem(
      agencyAdmin,
      {
        key,
        name: key,
        phase: 1,
        setupCents: setup * 100,
        monthlyCents: monthly * 100,
        anchorSetupCents: setup * 100,
        anchorMonthlyCents: monthly * 100,
        needsConsent: false,
        sortOrder: i,
      },
      { db },
    );
  prospectId = (
    await createAgencyProspect(
      agencyAdmin,
      {
        businessName: "Roi Prospect",
        source: "manual",
        email: "roi-1@example.test",
      },
      { db },
    )
  ).id;
  await saveAuditInputs(agencyAdmin, { prospectId, ...audit }, { db });
  await agency.test
    .admin`delete from client_build_systems where tenant_id = ${tenant}`;
  await agency.test
    .admin`insert into client_build_systems (tenant_id, system_key, name, stage, phase)
    values (${tenant}, 'quote_followup', 'Quote follow-up', 'building', 1),
           (${tenant}, 'reactivation', 'Reactivation', 'planned', 2),
           (${tenant}, 'custom_thing', 'Custom thing', 'planned', 3)`;
});
afterAll(async () => {
  await agency?.close();
});

describe("S1-20 client payback and ROI", () => {
  it("SPEC-PR-20-A1 a client with no linked audit reports not linked, never a guess", async () => {
    expect(await getClientRoi(admin, tenant, { db })).toEqual({
      linked: false,
    });
  });

  it("SPEC-PR-20-A2 only an admin links or reads; a VA is refused", async () => {
    await expect(
      setClientRoiSource(va, tenant, { prospectId }, { db }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(getClientRoi(va, tenant, { db })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("SPEC-PR-20-A3 a link needs exactly one of deal or prospect", async () => {
    await expect(
      setClientRoiSource(admin, tenant, {}, { db }),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
    await expect(
      setClientRoiSource(
        admin,
        tenant,
        { prospectId, dealId: prospectId },
        { db },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("SPEC-PR-20-A4 prices the client systems from the linked audit, with three scenarios", async () => {
    await setClientRoiSource(admin, tenant, { prospectId }, { db });
    const roi = await getClientRoi(admin, tenant, { db });
    if (!roi.linked) throw new Error("expected linked");
    expect(roi.auditVersion).toBe(1);
    expect(
      roi.systems
        .map((s) => [s.key, s.phase, s.line !== null])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ["custom_thing", 3, false],
      ["quote_followup", 1, true],
      ["reactivation", 2, true],
    ]);
    expect(roi.totals.setupCents).toBeGreaterThan(0);
    expect(roi.scenarios.conservative.liftSixMonthCents).toBeGreaterThan(0);
    expect(roi.scenarios.optimistic.liftSixMonthCents).toBeGreaterThan(
      roi.scenarios.expected.liftSixMonthCents,
    );
    expect(roi.estimateLine).toBe(ESTIMATE_LINE);
  });

  it("SPEC-PR-20-A5 a paused system is listed but left out of the price", async () => {
    await setSystemPaused(admin, tenant, "reactivation", true, { db });
    const roi = await getClientRoi(admin, tenant, { db });
    if (!roi.linked) throw new Error("expected linked");
    const r = roi.systems.find((s) => s.key === "reactivation")!;
    expect(r).toMatchObject({ paused: true, line: null });
    expect(
      roi.systems.find((s) => s.key === "quote_followup")!.line,
    ).not.toBeNull();
    await setSystemPaused(admin, tenant, "reactivation", false, { db });
  });

  it("SPEC-PR-20-A6 linking is audited and a link to a missing audit reads as not linked", async () => {
    const rows = await agency.test
      .admin`select 1 from audit_log where action = 'client_roi.link_set'`;
    expect(rows.length).toBeGreaterThan(0);
    const other = (
      await createAgencyProspect(
        agencyAdmin,
        {
          businessName: "No Audit",
          source: "manual",
          email: "roi-2@example.test",
        },
        { db },
      )
    ).id;
    await setClientRoiSource(admin, tenant, { prospectId: other }, { db });
    expect(await getClientRoi(admin, tenant, { db })).toEqual({
      linked: false,
    });
  });
});
