import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Actor } from "@/server/auth/permissions";
import { createDb, type Db } from "@/server/db/client";
import {
  createDeal,
  createStage,
  deleteDeal,
  deleteStage,
  getBoard,
  getDeal,
  listDeals,
  listStages,
  listStagesWithCounts,
  moveDeal,
  reorderStages,
  seedDefaultPipeline,
  updateDeal,
  updateStage,
} from "@/server/deals";
import { AppError, ValidationError } from "@/server/errors";
import { stopJobs } from "@/server/jobs";
import { IDS, seedTwoTenants } from "../helpers/fixtures";
import { createTestDatabase, type TestDatabase } from "../helpers/db";

// KOS-185: offline tests for deals/service.ts and deals/stages.ts with two synthetic tenants.
// Real Postgres (throwaway database) only; fetch is replaced so any outbound HTTP call fails the
// test. Provider mode stays stub and outbound stays off (nothing here enables either).

const T1 = "33333333-3333-4333-8333-333333333333";
const T2 = "44444444-4444-4444-8444-444444444444";
const OWNER_1 = "aaaaaaa1-0000-4000-8000-000000000001"; // IDS.ownerA, member of T1 only
const owner = (t: string) => ({
  tenantId: t,
  userId: IDS.ownerA,
  role: "owner" as const,
});
const actor = (t: string, role: "owner" | "staff"): Actor => ({
  userId: OWNER_1,
  kyneticRole: null,
  membership: { tenantId: t, role, canExport: false, canBulkDelete: false },
  viewAs: null,
});

let tdb: TestDatabase;
let opts: { db: Db };
const fetchSpy = vi.fn(() => {
  throw new Error("network call attempted in an offline test");
});

beforeAll(async () => {
  vi.stubGlobal("fetch", fetchSpy);
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  for (const [id, slug] of [
    [T1, "tenant-one"],
    [T2, "tenant-two"],
  ]) {
    await tdb.admin`insert into tenants (id, slug, name, plan, timezone)
      values (${id}, ${slug}, ${slug}, 'founding', 'America/Los_Angeles')`;
    await tdb.admin`insert into memberships (tenant_id, user_id, role) values (${id}, ${IDS.ownerA}, 'owner')`;
    await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, level) values (${id}, 'crm', true, 'lite')`;
  }
  opts = { db: createDb(tdb.app) };
  process.env.APP_BASE_URL = "http://localhost:3000";
  process.env.DATABASE_URL = tdb.urls.app;
  process.env.DATABASE_URL_WORKER = tdb.urls.worker;
  process.env.DATABASE_URL_AUTH = tdb.authUrl;
  process.env.BETTER_AUTH_SECRET = "x".repeat(32);
  process.env.APP_ENCRYPTION_KEY = "y".repeat(32);
  await seedDefaultPipeline(owner(T1), opts);
  await seedDefaultPipeline(owner(T2), opts);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await stopJobs();
  await tdb?.drop();
});
beforeEach(() => {
  fetchSpy.mockClear();
});

const stageIdOf = async (t: string, name: string) =>
  (await listStages(owner(t), undefined, opts)).find((s) => s.name === name)!
    .id;

/** The whole stored row, through the superuser connection, so a refusal can be proven a no-op. */
const rawDeal = async (id: string) => {
  const [row] = await tdb.admin`select * from deals where id = ${id}`;
  return row;
};
const auditCount = async (action: string, entityId?: string) => {
  const rows = entityId
    ? await tdb.admin`select count(*)::int n from audit_log where action = ${action} and entity_id = ${entityId}`
    : await tdb.admin`select count(*)::int n from audit_log where action = ${action}`;
  return rows[0].n as number;
};
const events = async (name: string, dealId: string) =>
  (
    await tdb.admin`select data from pgboss.job where name = 'event.dispatch' and data->>'name' = ${name} and data->'payload'->>'dealId' = ${dealId}`
  ).length;

describe("moving a deal between stages (service.ts moveDeal)", () => {
  it("moves a synthetic deal to a valid stage of its own pipeline", async () => {
    const d = await createDeal(
      owner(T1),
      { title: "Own pipeline", valueCents: 123_456 },
      opts,
    );
    const contacted = await stageIdOf(T1, "Contacted");
    const moved = await moveDeal(owner(T1), d.id, { stageId: contacted }, opts);
    expect(moved.stageId).toBe(contacted);
    expect(moved.pipelineId).toBe(d.pipelineId);
    expect(moved.valueCents).toBe(123_456);
    expect((await rawDeal(d.id)).stage_id).toBe(contacted);
    expect(await auditCount("deal.move", d.id)).toBe(1);
    expect(await events("deal.stage_changed", d.id)).toBe(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses another tenant's stage and leaves the deal byte-for-byte unchanged", async () => {
    const d = await createDeal(
      owner(T1),
      { title: "Cross tenant", valueCents: 5_000 },
      opts,
    );
    const foreignStage = await stageIdOf(T2, "Contacted");
    const before = await rawDeal(d.id);
    const audits = await auditCount("deal.move");
    await expect(
      moveDeal(owner(T1), d.id, { stageId: foreignStage }, opts),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await rawDeal(d.id)).toEqual(before);
    expect(await auditCount("deal.move")).toBe(audits);
    expect(await events("deal.stage_changed", d.id)).toBe(0);
    expect((await getDeal(owner(T1), d.id, opts)).stageId).toBe(
      before.stage_id,
    );
  });

  it("the other tenant cannot move tenant one's deal, even into its own stage", async () => {
    const d = await createDeal(owner(T1), { title: "Not yours" }, opts);
    const before = await rawDeal(d.id);
    await expect(
      moveDeal(
        owner(T2),
        d.id,
        { stageId: await stageIdOf(T2, "Contacted") },
        opts,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      moveDeal(
        owner(T2),
        d.id,
        { stageId: await stageIdOf(T1, "Contacted") },
        opts,
      ),
    ).rejects.toBeTruthy();
    expect(await rawDeal(d.id)).toEqual(before);
  });

  it("refuses a stage of a second pipeline of the same tenant (wrong_pipeline)", async () => {
    const [p2] =
      await tdb.admin`insert into pipelines (tenant_id, name, is_default)
      values (${T1}, 'Second', false) returning id`;
    const [s2] =
      await tdb.admin`insert into pipeline_stages (tenant_id, pipeline_id, name, position)
      values (${T1}, ${p2.id}, 'Elsewhere', 0) returning id`;
    const d = await createDeal(owner(T1), { title: "Wrong pipeline" }, opts);
    const before = await rawDeal(d.id);
    await expect(
      moveDeal(owner(T1), d.id, { stageId: s2.id }, opts),
    ).rejects.toMatchObject({
      fieldErrors: { stageId: ["wrong_pipeline"] },
    });
    expect(await rawDeal(d.id)).toEqual(before);
    await expect(
      createDeal(owner(T1), { title: "x", stageId: s2.id }, opts),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("refuses invalid stage ids and anchors without changing the deal", async () => {
    const d = await createDeal(owner(T1), { title: "Invalid inputs" }, opts);
    const other = await createDeal(owner(T1), { title: "Neighbour" }, opts);
    const before = await rawDeal(d.id);
    const contacted = await stageIdOf(T1, "Contacted");
    const bad: Array<[string, Parameters<typeof moveDeal>[2]]> = [
      ["unknown stage", { stageId: crypto.randomUUID() }],
      ["not a uuid", { stageId: "not-a-uuid" }],
      ["empty", { stageId: "" }],
      ["self anchor", { stageId: contacted, afterDealId: d.id }],
      ["anchor not in stage", { stageId: contacted, afterDealId: other.id }],
      ["extra key", { stageId: contacted, foo: 1 } as never],
      [
        "lost reason too long",
        { stageId: contacted, lostReason: "x".repeat(501) },
      ],
    ];
    for (const [label, input] of bad) {
      await expect(
        moveDeal(owner(T1), d.id, input, opts),
        label,
      ).rejects.toBeInstanceOf(ValidationError);
    }
    await expect(
      moveDeal(owner(T1), "not-a-uuid", { stageId: contacted }, opts),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      moveDeal(owner(T1), crypto.randomUUID(), { stageId: contacted }, opts),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await rawDeal(d.id)).toEqual(before);
  });

  it("Lost needs a reason, Won and Lost stamp, and moving out clears the stamps", async () => {
    const d = await createDeal(owner(T1), { title: "Outcome" }, opts);
    const lost = await stageIdOf(T1, "Lost");
    const won = await stageIdOf(T1, "Won");
    const before = await rawDeal(d.id);
    await expect(
      moveDeal(owner(T1), d.id, { stageId: lost }, opts),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      moveDeal(owner(T1), d.id, { stageId: lost, lostReason: "   " }, opts),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await rawDeal(d.id)).toEqual(before);

    const l = await moveDeal(
      owner(T1),
      d.id,
      { stageId: lost, lostReason: "Price" },
      opts,
    );
    expect(l.lostAt).not.toBeNull();
    expect(l.lostReason).toBe("Price");
    expect(l.wonAt).toBeNull();
    expect(await events("deal.lost", d.id)).toBe(1);

    const w = await moveDeal(owner(T1), d.id, { stageId: won }, opts);
    expect(w.wonAt).not.toBeNull();
    expect(w.lostAt).toBeNull();
    expect(w.lostReason).toBeNull();
    expect(await events("deal.won", d.id)).toBe(1);

    const back = await moveDeal(
      owner(T1),
      d.id,
      { stageId: await stageIdOf(T1, "New") },
      opts,
    );
    expect(back.wonAt).toBeNull();
    expect(back.lostAt).toBeNull();
  });

  it("a reorder inside one column writes the position only: no audit row, no event", async () => {
    const a = await createDeal(owner(T1), { title: "Col A" }, opts);
    const b = await createDeal(owner(T1), { title: "Col B" }, opts);
    const audits = await auditCount("deal.move", b.id);
    const moved = await moveDeal(
      owner(T1),
      b.id,
      { stageId: b.stageId, afterDealId: null },
      opts,
    );
    expect(moved.position < a.position).toBe(true);
    expect(await auditCount("deal.move", b.id)).toBe(audits);
    expect(await events("deal.stage_changed", b.id)).toBe(0);
  });

  it("a soft-deleted deal cannot be moved", async () => {
    const d = await createDeal(owner(T1), { title: "Deleted" }, opts);
    await deleteDeal(owner(T1), d.id, opts);
    await expect(
      moveDeal(
        owner(T1),
        d.id,
        { stageId: await stageIdOf(T1, "Contacted") },
        opts,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("a read-only view-as session cannot move a deal", async () => {
    const d = await createDeal(owner(T1), { title: "Read only" }, opts);
    const before = await rawDeal(d.id);
    await expect(
      moveDeal(
        { ...owner(T1), readOnly: true },
        d.id,
        { stageId: await stageIdOf(T1, "Contacted") },
        opts,
      ),
    ).rejects.toThrow();
    expect(await rawDeal(d.id)).toEqual(before);
  });
});

describe("deal visibility between two tenants (service.ts reads)", () => {
  it("lists, boards and gets never leak across tenants", async () => {
    const mine = await createDeal(
      owner(T1),
      { title: "T1 secret", source: "vis-src" },
      opts,
    );
    const theirs = await createDeal(
      owner(T2),
      { title: "T2 secret", source: "vis-src" },
      opts,
    );
    expect(
      (await listDeals(owner(T1), { source: "vis-src" }, opts)).map(
        (d) => d.id,
      ),
    ).toEqual([mine.id]);
    expect(
      (await listDeals(owner(T2), { source: "vis-src" }, opts)).map(
        (d) => d.id,
      ),
    ).toEqual([theirs.id]);
    const board1 = await getBoard(owner(T1), { source: "vis-src" }, opts);
    const ids1 = board1.columns.flatMap((c) => c.deals.map((d) => d.id));
    expect(ids1).toEqual([mine.id]);
    await expect(getDeal(owner(T1), theirs.id, opts)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      updateDeal(owner(T1), theirs.id, { title: "x" }, opts),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(deleteDeal(owner(T1), theirs.id, opts)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect((await rawDeal(theirs.id)).title).toBe("T2 secret");
    expect((await rawDeal(theirs.id)).deleted_at).toBeNull();
  });

  it("filtering by another tenant's pipeline or stage id returns nothing", async () => {
    const t2 = await createDeal(owner(T2), { title: "T2 filter" }, opts);
    expect(
      await listDeals(owner(T1), { pipelineId: t2.pipelineId }, opts),
    ).toEqual([]);
    expect(await listDeals(owner(T1), { stageId: t2.stageId }, opts)).toEqual(
      [],
    );
  });

  it("a deal cannot be created with a member of another tenant as owner", async () => {
    await expect(
      createDeal(owner(T1), { title: "Bad owner", ownerId: IDS.ownerB }, opts),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("money on deals (cents in, cents out)", () => {
  it("stores integer cents, refuses fractions, negatives and values over the ceiling", async () => {
    const d = await createDeal(
      owner(T1),
      { title: "Money", valueCents: 1_250_050 },
      opts,
    );
    expect(d.valueCents).toBe(1_250_050);
    for (const valueCents of [12.5, -1, 2_147_483_648]) {
      await expect(
        createDeal(owner(T1), { title: "bad", valueCents }, opts),
        String(valueCents),
      ).rejects.toBeInstanceOf(ValidationError);
      await expect(
        updateDeal(owner(T1), d.id, { valueCents }, opts),
        String(valueCents),
      ).rejects.toBeInstanceOf(ValidationError);
    }
    expect((await rawDeal(d.id)).value_cents).toBe(1_250_050);
    const max = await createDeal(
      owner(T1),
      { title: "Max", valueCents: 2_147_483_647 },
      opts,
    );
    expect(max.valueCents).toBe(2_147_483_647);
  });

  it("board column totals are exact integer sums per tenant and move with the deal", async () => {
    // A fresh column in tenant two so earlier tests do not affect the sums.
    const actorOwner = actor(T2, "owner");
    const col = (
      await createStage(owner(T2), actorOwner, { name: "Money col" }, opts)
    ).find((s) => s.name === "Money col")!;
    const cents = [10, 20, 33, 1_999, 1];
    const created = [];
    for (const [i, valueCents] of cents.entries()) {
      created.push(
        await createDeal(
          owner(T2),
          { title: `m${i}`, valueCents, stageId: col.id },
          opts,
        ),
      );
    }
    const total = cents.reduce((a, b) => a + b, 0); // 2063
    const colOf = async (t: string) =>
      (await getBoard(owner(t), {}, opts)).columns.find(
        (c) => c.stage.id === col.id,
      )!;
    expect((await colOf(T2)).totalCents).toBe(total);
    expect((await colOf(T2)).count).toBe(5);
    await moveDeal(
      owner(T2),
      created[3].id,
      { stageId: await stageIdOf(T2, "Contacted") },
      opts,
    );
    expect((await colOf(T2)).totalCents).toBe(total - 1_999);
    await deleteDeal(owner(T2), created[0].id, opts);
    expect((await colOf(T2)).totalCents).toBe(total - 1_999 - 10);
    // Tenant one's board has no such column at all.
    expect(
      (await getBoard(owner(T1), {}, opts)).columns.some(
        (c) => c.stage.id === col.id,
      ),
    ).toBe(false);
  });
});

describe("concurrency", () => {
  it("parallel moves of one deal end in exactly one of the requested stages with matching audit", async () => {
    const d = await createDeal(owner(T1), { title: "Race one deal" }, opts);
    const names = [
      "Contacted",
      "Qualified",
      "Estimate Booked",
      "Estimate Done",
      "Quoted",
    ];
    const targets = await Promise.all(names.map((n) => stageIdOf(T1, n)));
    const results = await Promise.allSettled(
      targets.map((stageId) => moveDeal(owner(T1), d.id, { stageId }, opts)),
    );
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const finalRow = await rawDeal(d.id);
    expect(targets).toContain(finalRow.stage_id);
    // Row locking makes the moves run one after another: every move had a real stage change.
    expect(await auditCount("deal.move", d.id)).toBe(targets.length);
    expect(await events("deal.stage_changed", d.id)).toBe(targets.length);
    const [{ n }] =
      await tdb.admin`select count(*)::int n from deals where id = ${d.id}`;
    expect(n).toBe(1);
  });

  it("a move racing a delete leaves the deal either moved-then-deleted or not moved, never half", async () => {
    const d = await createDeal(owner(T1), { title: "Race delete" }, opts);
    const target = await stageIdOf(T1, "Qualified");
    const [m, del] = await Promise.allSettled([
      moveDeal(owner(T1), d.id, { stageId: target }, opts),
      deleteDeal(owner(T1), d.id, opts),
    ]);
    expect(del.status).toBe("fulfilled");
    const row = await rawDeal(d.id);
    expect(row.deleted_at).not.toBeNull();
    if (m.status === "fulfilled") expect(row.stage_id).toBe(target);
    else expect(m.reason).toMatchObject({ code: "NOT_FOUND" });
  });

  it("parallel moves of two deals into one column all succeed and keep that column intact", async () => {
    const target = await stageIdOf(T1, "Quoted");
    const ds = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        createDeal(owner(T1), { title: `col ${i}` }, opts),
      ),
    );
    const results = await Promise.allSettled(
      ds.map((d) => moveDeal(owner(T1), d.id, { stageId: target }, opts)),
    );
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const rows =
      await tdb.admin`select id, position from deals where id = any(${ds.map((d) => d.id)}) and stage_id = ${target}`;
    expect(rows.length).toBe(6);
  });

  // DEFECT D-1 (see docs/reviews/deal-pipeline-offline-tests.md): moveDeal and createDeal compute
  // the next position from a read of the column without locking it, so parallel moves into one
  // column can get the same position key. Cards still render (ties are broken by id) but their
  // manual order is not guaranteed. `it.fails` keeps the suite green and turns red when fixed,
  // which is the signal to delete `.fails`.
  it.fails(
    "D-1: parallel moves into one column get distinct position keys",
    async () => {
      const target = await stageIdOf(T1, "Estimate Done");
      const ds = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          createDeal(owner(T1), { title: `pos ${i}` }, opts),
        ),
      );
      await Promise.all(
        ds.map((d) => moveDeal(owner(T1), d.id, { stageId: target }, opts)),
      );
      const rows =
        await tdb.admin`select position from deals where id = any(${ds.map((d) => d.id)})`;
      expect(new Set(rows.map((r) => r.position)).size).toBe(rows.length);
    },
  );

  it.fails(
    "D-1: parallel createDeal calls into one stage get distinct position keys",
    async () => {
      const stage = await stageIdOf(T2, "Qualified");
      const ds = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          createDeal(owner(T2), { title: `cpos ${i}`, stageId: stage }, opts),
        ),
      );
      expect(new Set(ds.map((d) => d.position)).size).toBe(ds.length);
    },
  );

  it("parallel createStage calls keep unique names and contiguous positions", async () => {
    const A = actor(T1, "owner");
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) =>
        createStage(owner(T1), A, { name: `Race stage ${i}` }, opts),
      ),
    );
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const stages = await listStagesWithCounts(owner(T1), undefined, opts);
    expect(stages.map((s) => s.position)).toEqual(stages.map((_, i) => i));
    expect(new Set(stages.map((s) => s.name.toLowerCase())).size).toBe(
      stages.length,
    );
    // Won and Lost stay at the end.
    expect(stages.slice(-2).map((s) => s.name)).toEqual(["Won", "Lost"]);
  });

  it("parallel createStage with the same name: exactly one wins, the rest are refused", async () => {
    const A = actor(T1, "owner");
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () =>
        createStage(owner(T1), A, { name: "Same Name" }, opts),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
    expect(
      results
        .filter((r) => r.status === "rejected")
        .every(
          (r) => (r as PromiseRejectedResult).reason instanceof ValidationError,
        ),
    ).toBe(true);
    const stages = await listStagesWithCounts(owner(T1), undefined, opts);
    expect(
      stages.filter((s) => s.name.toLowerCase() === "same name").length,
    ).toBe(1);
  });

  it("a deal move racing deletion of its stage ends in a valid stage", async () => {
    const A = actor(T1, "owner");
    const stages = await createStage(owner(T1), A, { name: "Doomed" }, opts);
    const doomed = stages.find((s) => s.name === "Doomed")!.id;
    const d = await createDeal(
      owner(T1),
      { title: "In doomed", stageId: doomed },
      opts,
    );
    const keep = await stageIdOf(T1, "Contacted");
    await Promise.allSettled([
      deleteStage(owner(T1), A, doomed, { moveToStageId: keep }, opts),
      moveDeal(
        owner(T1),
        d.id,
        { stageId: await stageIdOf(T1, "Qualified") },
        opts,
      ),
    ]);
    const row = await rawDeal(d.id);
    const [exists] =
      await tdb.admin`select id from pipeline_stages where id = ${row.stage_id}`;
    expect(exists).toBeTruthy(); // never points at the deleted stage
  });
});

describe("stages.ts isolation and validation", () => {
  it("one tenant cannot rename, reorder or delete the other tenant's stages (nothing changes)", async () => {
    const A1 = actor(T1, "owner");
    const t2Before = await listStagesWithCounts(owner(T2), undefined, opts);
    const foreign = t2Before[1];
    await expect(
      updateStage(owner(T1), A1, foreign.id, { name: "Hacked" }, opts),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      deleteStage(owner(T1), A1, foreign.id, {}, opts),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      reorderStages(
        owner(T1),
        A1,
        { stageIds: t2Before.map((s) => s.id).reverse() },
        opts,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createStage(
        owner(T1),
        A1,
        { name: "x", pipelineId: foreign.pipelineId },
        opts,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await listStagesWithCounts(owner(T2), undefined, opts)).toEqual(
      t2Before,
    );
  });

  it("deleteStage refuses a move-to stage from another tenant and keeps deals in place", async () => {
    const A1 = actor(T1, "owner");
    const stages = await createStage(
      owner(T1),
      A1,
      { name: "Has deals" },
      opts,
    );
    const sid = stages.find((s) => s.name === "Has deals")!.id;
    const d = await createDeal(
      owner(T1),
      { title: "Stuck", stageId: sid },
      opts,
    );
    await expect(
      deleteStage(
        owner(T1),
        A1,
        sid,
        { moveToStageId: await stageIdOf(T2, "Contacted") },
        opts,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      deleteStage(owner(T1), A1, sid, {}, opts),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      deleteStage(owner(T1), A1, sid, { moveToStageId: sid }, opts),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      deleteStage(
        owner(T1),
        A1,
        sid,
        { moveToStageId: await stageIdOf(T1, "Won") },
        opts,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    expect((await rawDeal(d.id)).stage_id).toBe(sid);
    const [still] =
      await tdb.admin`select id from pipeline_stages where id = ${sid}`;
    expect(still).toBeTruthy();
  });

  it("Won and Lost cannot be deleted; names are unique in any case; probability is bounded", async () => {
    const A1 = actor(T1, "owner");
    await expect(
      deleteStage(owner(T1), A1, await stageIdOf(T1, "Won"), {}, opts),
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      createStage(owner(T1), A1, { name: "lOsT" }, opts),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createStage(owner(T1), A1, { name: "Bad prob", probability: 101 }, opts),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      updateStage(
        owner(T1),
        A1,
        await stageIdOf(T1, "New"),
        { probability: -1 },
        opts,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createStage(owner(T1), A1, { name: "   " }, opts),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      updateStage(owner(T1), A1, "not-a-uuid", { name: "x" }, opts),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("staff cannot change stages and nothing is written; deleting a stage moves its deals in order", async () => {
    const S = actor(T1, "staff");
    const before = await listStagesWithCounts(owner(T1), undefined, opts);
    await expect(
      createStage(owner(T1), S, { name: "Staff try" }, opts),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(await listStagesWithCounts(owner(T1), undefined, opts)).toEqual(
      before,
    );

    const A1 = actor(T1, "owner");
    const sid = (
      await createStage(owner(T1), A1, { name: "Order me" }, opts)
    ).find((s) => s.name === "Order me")!.id;
    const keep = await stageIdOf(T1, "Qualified");
    const x = await createDeal(
      owner(T1),
      { title: "first", stageId: sid },
      opts,
    );
    const y = await createDeal(
      owner(T1),
      { title: "second", stageId: sid },
      opts,
    );
    const eventsBefore = await events("deal.stage_changed", x.id);
    await deleteStage(owner(T1), A1, sid, { moveToStageId: keep }, opts);
    const [rx, ry] = [await rawDeal(x.id), await rawDeal(y.id)];
    expect([rx.stage_id, ry.stage_id]).toEqual([keep, keep]);
    expect(rx.position < ry.position).toBe(true);
    // Settings move, not a customer step: no stage_changed event (DC-105).
    expect(await events("deal.stage_changed", x.id)).toBe(eventsBefore);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
