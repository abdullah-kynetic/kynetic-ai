import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adminNavGroups, withCommandCenterNav } from "@/config/nav-config";
import { visibleNavGroups } from "@/config/nav-registry";

const urls = (groups: typeof adminNavGroups) =>
  groups.flatMap((g) => g.items.map((i) => i.url));
const ctx = {
  keys: new Set(["platform"]),
  crmLevel: null,
} as unknown as Parameters<typeof visibleNavGroups>[1];

describe("Command Center navigation", () => {
  it("the standard admin menu does not list it (so it is absent while the flag is off)", () => {
    expect(urls(adminNavGroups)).not.toContain("/admin/command-center");
  });

  it("when added, it sits after Today and only the admin role sees it", () => {
    const withIt = withCommandCenterNav(adminNavGroups);
    expect(urls(withIt).slice(0, 2)).toEqual([
      "/admin",
      "/admin/command-center",
    ]);
    expect(urls(visibleNavGroups(withIt, ctx, "admin"))).toContain(
      "/admin/command-center",
    );
    for (const role of ["va", "support"] as const)
      expect(urls(visibleNavGroups(withIt, ctx, role as never))).not.toContain(
        "/admin/command-center",
      );
  });

  it("does not change the original list", () => {
    const before = urls(adminNavGroups).join();
    withCommandCenterNav(adminNavGroups);
    expect(urls(adminNavGroups).join()).toBe(before);
  });
});

describe("migration 1640 is additive only", () => {
  const sql = readFileSync(
    join(process.cwd(), "drizzle", "1640_command_center.sql"),
    "utf8",
  ).replace(/--.*$/gm, "");

  it("never drops, truncates, deletes from or rewrites data", () => {
    expect(sql).not.toMatch(
      /\bDROP\s+(TABLE|COLUMN|CONSTRAINT|INDEX|POLICY|FUNCTION)\b/i,
    );
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(sql).not.toMatch(/\bINSERT\s+INTO\b/i); // no seed rows
  });

  it("only creates cc_ tables and only alters its own tables", () => {
    for (const m of sql.matchAll(/CREATE TABLE\s+(\w+)/gi))
      expect(m[1]).toMatch(/^cc_/);
    for (const m of sql.matchAll(/ALTER TABLE\s+(\w+)/gi))
      expect(m[1]).toMatch(/^cc_/);
  });
});
