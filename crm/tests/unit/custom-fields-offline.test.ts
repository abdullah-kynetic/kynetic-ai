import { PgDialect } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { contacts } from "@/server/db/schema";
import { ValidationError } from "@/server/errors";
import {
  checkCustomFilters,
  customFilterSchema,
  customFilterSql,
} from "@/server/custom-fields/filters";
import {
  createFieldDefSchema,
  reorderFieldDefsSchema,
  updateFieldDefSchema,
} from "@/server/custom-fields/schemas";
import {
  CUSTOM_FIELD_TYPES,
  checkCustomValues,
  valueSchemaFor,
  type CustomFieldDef,
} from "@/server/custom-fields/types";

const state = vi.hoisted(() => ({
  user: { id: "u-1", kyneticRole: null as "admin" | "va" | null },
  shell: null as null | { tenant: { id: string } | null; role: string },
  membership: null as null | { tenantId: string; role: "owner" | "staff" },
  kyneticRole: null as "admin" | "va" | null,
  viewAs: null as null | { tenantId: string; write: boolean },
  seenCookie: undefined as string | undefined,
  seenActorTenant: undefined as string | undefined,
}));

vi.mock("@/server/auth", () => ({ requireUser: async () => state.user }));
vi.mock("@/server/shell", () => ({
  loadShellContext: async (_h: Headers, tenantCookie?: string) => {
    state.seenCookie = tenantCookie;
    return state.shell;
  },
}));
vi.mock("@/server/auth/actor", () => ({
  resolveActor: async (_u: unknown, tenantId: string) => {
    state.seenActorTenant = tenantId;
    return {
      userId: "u-1",
      kyneticRole: state.kyneticRole,
      membership: state.membership && {
        canExport: false,
        canBulkDelete: false,
        ...state.membership,
      },
      viewAs: state.viewAs,
    };
  },
}));

// KOS-208: offline tests for custom field definitions, value checks, filters and the settings
// scope (service.ts is covered with a real Postgres in tests/integration/custom-fields-offline).
// Synthetic data only. Any network call fails the run (see the fetch guard below).

const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (() => {
    throw new Error("offline test: network call attempted");
  }) as typeof fetch;
});
afterEach(() => {
  expect(globalThis.fetch).not.toBe(realFetch);
});

it("network guard: any fetch from these tests throws", () => {
  expect(() => fetch("https://example.test/")).toThrow(
    "network call attempted",
  );
});

const def = (
  over: Partial<CustomFieldDef> & Pick<CustomFieldDef, "key" | "type">,
): CustomFieldDef => ({
  id: crypto.randomUUID(),
  entity: "contact",
  label: over.key,
  options: [],
  showInTable: false,
  filterable: true,
  importable: true,
  position: 0,
  ...over,
});

const TENANT_A_DEFS = [
  def({ key: "visit_count", type: "number" }),
  def({ key: "notes_text", type: "text" }),
  def({ key: "budget", type: "money" }),
  def({ key: "visit_on", type: "date" }),
  def({ key: "roof_type", type: "select", options: ["Tile", "Shingle"] }),
  def({ key: "extras", type: "multi_select", options: ["Gutters", "Solar"] }),
  def({ key: "insured", type: "checkbox" }),
];
// Tenant B has no visit_count field at all, only its own.
const TENANT_B_DEFS = [def({ key: "b_only", type: "text" })];

describe("KOS-208 supported field types", () => {
  it("knows exactly the seven documented types", () => {
    expect([...CUSTOM_FIELD_TYPES]).toEqual([
      "text",
      "number",
      "money",
      "date",
      "select",
      "multi_select",
      "checkbox",
    ]);
  });

  it("example: a numeric field accepts 12 and rejects nonnumeric text", () => {
    expect(checkCustomValues(TENANT_A_DEFS, { visit_count: 12 })).toEqual({
      ok: true,
      values: { visit_count: 12 },
    });
    for (const bad of [
      "twelve",
      "12",
      "abc",
      true,
      [12],
      {},
      NaN,
      Infinity,
      -Infinity,
    ]) {
      const r = checkCustomValues(TENANT_A_DEFS, { visit_count: bad });
      expect(r.ok, `value ${String(bad)}`).toBe(false);
      if (!r.ok) expect(Object.keys(r.errors)).toEqual(["custom.visit_count"]);
    }
  });

  it("another tenant's definitions cannot use that field (unknown_field)", () => {
    const r = checkCustomValues(TENANT_B_DEFS, { visit_count: 12 });
    expect(r).toEqual({
      ok: false,
      errors: { "custom.visit_count": ["unknown_field"] },
    });
    // ...and the other way round.
    expect(checkCustomValues(TENANT_A_DEFS, { b_only: "x" })).toEqual({
      ok: false,
      errors: { "custom.b_only": ["unknown_field"] },
    });
  });

  it("number boundaries: fractions and zero are fine, beyond safe integers are not", () => {
    const num = valueSchemaFor({ type: "number", options: [] });
    for (const ok of [
      0,
      -0.5,
      12.25,
      Number.MAX_SAFE_INTEGER,
      -Number.MAX_SAFE_INTEGER,
    ]) {
      expect(num.safeParse(ok).success, String(ok)).toBe(true);
    }
    for (const bad of [
      Number.MAX_SAFE_INTEGER + 2,
      -Number.MAX_SAFE_INTEGER - 2,
    ]) {
      expect(num.safeParse(bad).success, String(bad)).toBe(false);
    }
  });

  it("money is whole cents only", () => {
    const money = valueSchemaFor({ type: "money", options: [] });
    expect(money.safeParse(100000).success).toBe(true);
    expect(money.safeParse(0).success).toBe(true);
    expect(money.safeParse(-250).success).toBe(true);
    expect(money.safeParse(1000.5).success).toBe(false);
    expect(money.safeParse("1000").success).toBe(false);
  });

  it("text is trimmed, non-blank and capped at 2000 characters", () => {
    const text = valueSchemaFor({ type: "text", options: [] });
    expect(text.parse("  hi  ")).toBe("hi");
    expect(text.safeParse("x".repeat(2000)).success).toBe(true);
    expect(text.safeParse("x".repeat(2001)).success).toBe(false);
    expect(text.safeParse("   ").success).toBe(false);
  });

  it("date is a real calendar day, including leap days", () => {
    const date = valueSchemaFor({ type: "date", options: [] });
    expect(date.safeParse("2028-02-29").success).toBe(true);
    for (const bad of [
      "2027-02-29",
      "2026-13-01",
      "2026-00-10",
      "2026-1-1",
      "2026-10-26T00:00:00Z",
    ]) {
      expect(date.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("select and multi-select only accept declared options (case-sensitive)", () => {
    const r = checkCustomValues(TENANT_A_DEFS, {
      roof_type: "tile",
      extras: ["gutters"],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors["custom.roof_type"]).toEqual(["not_an_option"]);
      expect(r.errors["custom.extras"]).toEqual(["not_an_option"]);
    }
    expect(
      checkCustomValues(TENANT_A_DEFS, { extras: ["Solar", "Solar"] }),
    ).toMatchObject({
      ok: false,
      errors: { "custom.extras": ["duplicate"] },
    });
  });

  it("checkbox accepts only booleans; false is a real value, not empty", () => {
    expect(checkCustomValues(TENANT_A_DEFS, { insured: false })).toEqual({
      ok: true,
      values: { insured: false },
    });
    for (const bad of ["true", 1, 0, "yes"]) {
      expect(
        checkCustomValues(TENANT_A_DEFS, { insured: bad }).ok,
        String(bad),
      ).toBe(false);
    }
  });

  it("reports every bad key at once, never echoing the submitted value", () => {
    const r = checkCustomValues(TENANT_A_DEFS, {
      visit_count: "SECRET-LOOKING-VALUE",
      budget: 1.5,
      nope: 1,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.errors).toSorted()).toEqual([
        "custom.budget",
        "custom.nope",
        "custom.visit_count",
      ]);
      expect(JSON.stringify(r.errors)).not.toContain("SECRET-LOOKING-VALUE");
    }
  });
});

describe("KOS-208 definition schemas", () => {
  const base = {
    entity: "contact",
    key: "visit_count",
    label: "Visits",
    type: "number",
  } as const;

  it("applies the documented defaults", () => {
    expect(createFieldDefSchema.parse(base)).toEqual({
      ...base,
      options: [],
      showInTable: false,
      filterable: false,
      importable: true,
    });
  });

  it.each([
    ["too short", "a"],
    ["uppercase", "Visit"],
    ["leading digit", "1visit"],
    ["dash", "visit-count"],
    ["space", "visit count"],
    ["41+ chars after first", "a" + "b".repeat(41)],
    ["empty", ""],
  ])("rejects key: %s", (_n, key) => {
    expect(createFieldDefSchema.safeParse({ ...base, key }).success).toBe(
      false,
    );
  });

  it("accepts key length boundaries 2 and 41", () => {
    expect(createFieldDefSchema.safeParse({ ...base, key: "ab" }).success).toBe(
      true,
    );
    expect(
      createFieldDefSchema.safeParse({ ...base, key: "a" + "b".repeat(40) })
        .success,
    ).toBe(true);
  });

  it("label is trimmed and 1 to 100 characters", () => {
    expect(
      createFieldDefSchema.parse({ ...base, label: "  Visits  " }).label,
    ).toBe("Visits");
    expect(
      createFieldDefSchema.safeParse({ ...base, label: "   " }).success,
    ).toBe(false);
    expect(
      createFieldDefSchema.safeParse({ ...base, label: "x".repeat(100) })
        .success,
    ).toBe(true);
    expect(
      createFieldDefSchema.safeParse({ ...base, label: "x".repeat(101) })
        .success,
    ).toBe(false);
  });

  it("options: 1..100 distinct, trimmed, each up to 100 characters", () => {
    const sel = { ...base, type: "select" } as const;
    expect(createFieldDefSchema.safeParse(sel).success).toBe(false); // options_required
    const hundred = Array.from({ length: 100 }, (_, i) => `o${i}`);
    expect(
      createFieldDefSchema.safeParse({ ...sel, options: hundred }).success,
    ).toBe(true);
    expect(
      createFieldDefSchema.safeParse({ ...sel, options: [...hundred, "o100"] })
        .success,
    ).toBe(false);
    expect(
      createFieldDefSchema.safeParse({ ...sel, options: ["a", "a"] }).success,
    ).toBe(false);
    expect(
      createFieldDefSchema.safeParse({ ...sel, options: ["a", " "] }).success,
    ).toBe(false);
    expect(
      createFieldDefSchema.safeParse({ ...sel, options: ["x".repeat(101)] })
        .success,
    ).toBe(false);
    expect(
      createFieldDefSchema.parse({ ...sel, options: [" Tile "] }).options,
    ).toEqual(["Tile"]);
    // "Tile" and "tile" are different stored values.
    expect(
      createFieldDefSchema.safeParse({ ...sel, options: ["Tile", "tile"] })
        .success,
    ).toBe(true);
  });

  it("non-select types refuse options, for every non-select type", () => {
    for (const type of CUSTOM_FIELD_TYPES.filter(
      (t) => t !== "select" && t !== "multi_select",
    )) {
      expect(
        createFieldDefSchema.safeParse({ ...base, type, options: ["a"] })
          .success,
        type,
      ).toBe(false);
    }
  });

  it("refuses unknown entities, types and extra properties (e.g. a foreign tenantId)", () => {
    expect(
      createFieldDefSchema.safeParse({ ...base, entity: "invoice" }).success,
    ).toBe(false);
    expect(
      createFieldDefSchema.safeParse({ ...base, type: "file" }).success,
    ).toBe(false);
    expect(
      createFieldDefSchema.safeParse({ ...base, tenantId: crypto.randomUUID() })
        .success,
    ).toBe(false);
  });

  it("update schema is partial, strict, and cannot move a field between tenants or types", () => {
    expect(updateFieldDefSchema.parse({})).toEqual({});
    expect(updateFieldDefSchema.parse({ label: " New " })).toEqual({
      label: "New",
    });
    for (const bad of [
      { type: "text" },
      { key: "other" },
      { entity: "deal" },
      { tenantId: "x" },
    ]) {
      expect(
        updateFieldDefSchema.safeParse(bad).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });

  it("reorder schema needs 1..100 uuids", () => {
    const id = crypto.randomUUID();
    expect(
      reorderFieldDefsSchema.safeParse({ entity: "deal", ids: [id] }).success,
    ).toBe(true);
    expect(
      reorderFieldDefsSchema.safeParse({ entity: "deal", ids: [] }).success,
    ).toBe(false);
    expect(
      reorderFieldDefsSchema.safeParse({ entity: "deal", ids: ["nope"] })
        .success,
    ).toBe(false);
    expect(
      reorderFieldDefsSchema.safeParse({
        entity: "deal",
        ids: Array.from({ length: 101 }, () => crypto.randomUUID()),
      }).success,
    ).toBe(false);
  });
});

describe("KOS-208 filters: shape checks", () => {
  it("filter schema accepts each of the four shapes and refuses extras and empties", () => {
    expect(customFilterSchema.safeParse({ any: ["Tile"] }).success).toBe(true);
    expect(customFilterSchema.safeParse({ contains: " roof " })).toMatchObject({
      success: true,
      data: { contains: "roof" },
    });
    expect(customFilterSchema.safeParse({ eq: 12 }).success).toBe(true);
    expect(customFilterSchema.safeParse({ from: "2026-01-01" }).success).toBe(
      true,
    );
    expect(customFilterSchema.safeParse({ to: "2026-01-31" }).success).toBe(
      true,
    );
    for (const bad of [
      { any: [] },
      { any: [""] },
      { contains: "  " },
      { eq: NaN },
      { eq: Infinity },
      { eq: "12" },
      { from: "2026-02-31" },
      {},
      { from: undefined },
      { any: ["x"], eq: 1 },
    ]) {
      expect(
        customFilterSchema.safeParse(bad).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });

  it("every field type accepts only its own filter kind", () => {
    const kinds = {
      select: { any: ["Tile"] },
      multi_select: { any: ["Solar"] },
      checkbox: { any: ["true"] },
      text: { contains: "x" },
      number: { eq: 1 },
      money: { eq: 100 },
      date: { from: "2026-01-01" },
    } as const;
    const key = (t: string) => `f_${t}`;
    const defs = CUSTOM_FIELD_TYPES.map((t) =>
      def({
        key: key(t),
        type: t,
        options:
          t === "select" || t === "multi_select" ? ["Tile", "Solar"] : [],
      }),
    );
    for (const t of CUSTOM_FIELD_TYPES) {
      expect(checkCustomFilters(defs, { [key(t)]: kinds[t] })).toHaveLength(1);
      for (const other of CUSTOM_FIELD_TYPES) {
        const sameKind =
          Object.keys(kinds[other])[0] === Object.keys(kinds[t])[0];
        if (sameKind) continue;
        expect(
          () => checkCustomFilters(defs, { [key(t)]: kinds[other] }),
          `${t} with ${other} filter`,
        ).toThrow(ValidationError);
      }
    }
  });

  it("reports unknown, non-filterable and wrong-shape keys together, by custom.<key>", () => {
    const defs = [
      def({ key: "hidden_one", type: "text", filterable: false }),
      def({ key: "budget", type: "money" }),
    ];
    try {
      checkCustomFilters(defs, {
        hidden_one: { contains: "x" },
        budget: { contains: "x" },
        nope: { eq: 1 },
      });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      expect((e as ValidationError).fieldErrors).toEqual({
        "custom.hidden_one": ["not_filterable"],
        "custom.budget": ["wrong_filter"],
        "custom.nope": ["unknown_field"],
      });
    }
  });

  it("a filter cannot use another tenant's field, and bad key syntax is unknown", () => {
    expect(() =>
      checkCustomFilters(TENANT_B_DEFS, { visit_count: { eq: 12 } }),
    ).toThrow(ValidationError);
    expect(() =>
      checkCustomFilters(TENANT_A_DEFS, { "x'; drop table--": { eq: 1 } }),
    ).toThrow(ValidationError);
    expect(checkCustomFilters(TENANT_A_DEFS, {})).toEqual([]);
  });
});

describe("KOS-208 filters: generated SQL (parameterised, no interpolated user text)", () => {
  const dialect = new PgDialect();
  const render = (defs: CustomFieldDef[], key: string, filter: unknown) => {
    const [checked] = checkCustomFilters(defs, { [key]: filter as never });
    return dialect.sqlToQuery(customFilterSql(contacts.custom)(checked));
  };

  it("select any is a bound text array, not interpolated", () => {
    const q = render(TENANT_A_DEFS, "roof_type", {
      any: ["Tile'; DROP TABLE contacts;--"],
    });
    expect(q.sql).not.toContain("DROP");
    expect(q.params).toContain("Tile'; DROP TABLE contacts;--");
    expect(q.sql).toContain("::text[]");
  });

  it("multi-select uses the jsonb ?| operator", () => {
    expect(render(TENANT_A_DEFS, "extras", { any: ["Solar"] }).sql).toContain(
      "?|",
    );
  });

  it("checkbox treats a missing value as false and only ever emits true/false literals", () => {
    const q = render(TENANT_A_DEFS, "insured", { any: ["false"] });
    expect(q.sql).toContain("coalesce");
    expect(q.sql).toContain("ARRAY[false]::boolean[]");
    // Any string other than 'true' counts as false: nothing from the caller is interpolated.
    const q2 = render(TENANT_A_DEFS, "insured", {
      any: ["x'); drop table contacts; --"],
    });
    expect(q2.sql).toContain("ARRAY[false]::boolean[]");
    expect(q2.sql).not.toContain("drop");
  });

  it("text contains escapes LIKE wildcards and backslashes", () => {
    const q = render(TENANT_A_DEFS, "notes_text", { contains: "50%_off\\" });
    expect(q.sql).toContain("ILIKE");
    expect(q.params).toContain("%50\\%\\_off\\\\%");
  });

  it("number/money eq binds the number; date range emits only the given ends", () => {
    expect(render(TENANT_A_DEFS, "visit_count", { eq: 12 }).params).toContain(
      12,
    );
    const both = render(TENANT_A_DEFS, "visit_on", {
      from: "2026-01-01",
      to: "2026-01-31",
    });
    expect(both.sql).toContain(">=");
    expect(both.sql).toContain("<=");
    expect(both.sql).toContain(" AND ");
    const fromOnly = render(TENANT_A_DEFS, "visit_on", { from: "2026-01-01" });
    expect(fromOnly.sql).toContain(">=");
    expect(fromOnly.sql).not.toContain("<=");
  });

  it("the field key is bound as a parameter, never part of the SQL text", () => {
    const q = render(TENANT_A_DEFS, "visit_count", { eq: 1 });
    expect(q.sql).not.toContain("visit_count");
    expect(q.params).toContain("visit_count");
  });
});

describe("KOS-208 scope.ts (customFieldsScope)", () => {
  const TENANT_A = "11111111-1111-4111-8111-111111111111";
  const TENANT_B = "22222222-2222-4222-8222-222222222222";
  const call = async (cookie = `tenant_id=${TENANT_A}`) => {
    const { customFieldsScope } = await import("@/server/custom-fields/scope");
    return customFieldsScope(new Headers({ cookie }));
  };

  const reset = () => {
    state.shell = { tenant: { id: TENANT_A }, role: "owner" };
    state.membership = { tenantId: TENANT_A, role: "owner" };
    state.kyneticRole = null;
    state.viewAs = null;
    state.seenCookie = undefined;
    state.seenActorTenant = undefined;
  };

  it("owner of the tenant gets a context and may edit", async () => {
    reset();
    const r = await call();
    expect(r).toEqual({
      ctx: { tenantId: TENANT_A, userId: "u-1", role: "owner" },
      canEdit: true,
    });
    expect(state.seenCookie).toBe(TENANT_A);
    expect(state.seenActorTenant).toBe(TENANT_A);
  });

  it("staff of the tenant may read but not edit", async () => {
    reset();
    state.shell = { tenant: { id: TENANT_A }, role: "staff" };
    state.membership = { tenantId: TENANT_A, role: "staff" };
    const r = await call();
    expect(r?.canEdit).toBe(false);
    expect(r?.ctx.role).toBe("staff");
  });

  it("no resolved tenant means null (no context, no edit)", async () => {
    reset();
    state.shell = { tenant: null, role: "owner" };
    expect(await call()).toBeNull();
    state.shell = null;
    expect(await call()).toBeNull();
  });

  it("a membership in another tenant is not enough: tenant B's owner claiming A gets null", async () => {
    reset();
    state.membership = { tenantId: TENANT_B, role: "owner" };
    expect(await call()).toBeNull();
    state.membership = null;
    expect(await call()).toBeNull();
  });

  it("a Kynetic admin in a view-as session for this tenant reads, and edits only in write mode", async () => {
    reset();
    state.kyneticRole = "admin";
    state.membership = null;
    state.viewAs = { tenantId: TENANT_A, write: false };
    expect((await call())?.canEdit).toBe(false);
    state.viewAs = { tenantId: TENANT_A, write: true };
    expect((await call())?.canEdit).toBe(true);
    // View-as for a different tenant gives nothing here.
    state.viewAs = { tenantId: TENANT_B, write: true };
    expect(await call()).toBeNull();
  });

  it("cookie parsing: picks tenant_id among other cookies and decodes it; absent cookie passes undefined", async () => {
    reset();
    await call(`a=1; tenant_id=${encodeURIComponent(TENANT_A)}; b=2`);
    expect(state.seenCookie).toBe(TENANT_A);
    await call("a=1");
    expect(state.seenCookie).toBeUndefined();
  });
});

// Keeps the unused import honest if the SQL helpers change shape.
void sql;
