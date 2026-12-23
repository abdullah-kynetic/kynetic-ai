import { sql } from "drizzle-orm";
import { z } from "zod";
import { listBuildSystems } from "../admin/build-systems";
import { listSystemPhases } from "../admin/client-phases";
import { getDb, type Db } from "../db/client";
import { pgCode } from "../db/pg-error";
import { AppError } from "../errors";
import { withPlatform, type PlatformContext } from "../tenancy";
import { parseInput, uuidSchema } from "../validation";
import { listPricingCatalog } from "./pricing";
import {
  priceFromAudit,
  type ValuePricingQuote,
} from "./value-pricing-service";

// SPEC-PR-20 (S1-20). Payback and ROI view per client: the client's own systems priced from the saved audit
// linked to them, with conservative, expected and optimistic scenarios. Read only; nothing is stored or sent.
export const ESTIMATE_LINE =
  "Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary.";

type Options = { db?: Db };

const sourceSchema = z
  .strictObject({
    dealId: z.uuid().optional(),
    prospectId: z.uuid().optional(),
  })
  .refine((v) => Boolean(v.dealId) !== Boolean(v.prospectId), {
    message: "exactly_one_of_deal_or_prospect",
    path: ["dealId"],
  });

export type RoiSystem = {
  key: string;
  name: string;
  phase: 1 | 2 | 3;
  paused: boolean;
  line: {
    setupCents: number;
    monthlyCents: number;
    valueSixMonthCents: number;
    hasValueModel: boolean;
  } | null;
};

export type ClientRoi =
  | { linked: false }
  | {
      linked: true;
      auditVersion: number;
      estimateLine: string;
      systems: RoiSystem[];
      totals: ValuePricingQuote["totals"];
      scenarios: ValuePricingQuote["scenarios"];
      scaleBps: number;
      flag: ValuePricingQuote["flag"];
    };

function requireAdmin(ctx: PlatformContext) {
  if (ctx.role !== "admin") throw new AppError("FORBIDDEN");
}

/** Admin only. Points the client's ROI view at a saved audit (a deal or a prospect). Audited. */
export async function setClientRoiSource(
  ctx: PlatformContext,
  tenantId: string,
  raw: unknown,
  opts: Options = {},
): Promise<void> {
  requireAdmin(ctx);
  parseInput(uuidSchema, tenantId);
  const { dealId, prospectId } = parseInput(sourceSchema, raw);
  try {
    await withPlatform(
      ctx,
      (tx) =>
        tx.execute(
          sql`select admin_client_roi_link_set(${tenantId}::uuid, ${dealId ?? null}::uuid, ${prospectId ?? null}::uuid)`,
        ),
      { db: opts.db ?? getDb() },
    );
  } catch (err) {
    if (pgCode(err) === "P0002")
      throw new AppError("NOT_FOUND", { cause: err });
    if (pgCode(err) === "22023")
      throw new AppError("VALIDATION_FAILED", { cause: err });
    throw err;
  }
}

export async function getClientRoiSource(
  ctx: PlatformContext,
  tenantId: string,
  opts: Options = {},
): Promise<{ dealId: string | null; prospectId: string | null }> {
  requireAdmin(ctx);
  parseInput(uuidSchema, tenantId);
  const rows = await withPlatform(
    ctx,
    (tx) =>
      tx.execute<{ deal_id: string | null; prospect_id: string | null }>(
        sql`select * from admin_client_roi_link_get(${tenantId}::uuid)`,
      ),
    { db: opts.db ?? getDb() },
  );
  const r = Array.from(rows)[0];
  return { dealId: r?.deal_id ?? null, prospectId: r?.prospect_id ?? null };
}

/** Admin only. Prices the client's unpaused catalog systems from the linked audit's latest saved version. */
export async function getClientRoi(
  ctx: PlatformContext,
  tenantId: string,
  opts: Options = {},
): Promise<ClientRoi> {
  const source = await getClientRoiSource(ctx, tenantId, opts);
  if (!source.dealId && !source.prospectId) return { linked: false };
  const caller = { id: ctx.userId, kyneticRole: ctx.role };
  const [built, phases, catalog] = await Promise.all([
    listBuildSystems(ctx, tenantId, opts),
    listSystemPhases(ctx, tenantId, opts),
    listPricingCatalog(caller, opts),
  ]);
  const phaseOf = new Map(phases.map((p) => [p.key, p]));
  const inCatalog = new Set(catalog.map((c) => c.key));
  const rows = built.map((b) => ({
    key: b.key,
    name: b.name,
    phase: (phaseOf.get(b.key)?.phase ?? 1) as 1 | 2 | 3,
    paused: phaseOf.get(b.key)?.paused ?? false,
  }));
  const priced = rows
    .filter((r) => !r.paused && inCatalog.has(r.key))
    .map((r) => r.key);
  if (priced.length === 0) return { linked: false };
  let quote: ValuePricingQuote;
  try {
    quote = await priceFromAudit(
      caller,
      {
        ...(source.dealId
          ? { dealId: source.dealId }
          : { prospectId: source.prospectId }),
        systemKeys: priced,
      },
      opts,
    );
  } catch (err) {
    if (err instanceof AppError && err.code === "NOT_FOUND")
      return { linked: false };
    throw err;
  }
  const lineOf = new Map(quote.lines.map((l) => [l.key, l]));
  return {
    linked: true,
    auditVersion: quote.auditVersion,
    estimateLine: ESTIMATE_LINE,
    systems: rows.map((r) => {
      const l = lineOf.get(r.key);
      return {
        ...r,
        line: l
          ? {
              setupCents: l.setupCents,
              monthlyCents: l.monthlyCents,
              valueSixMonthCents: l.valueSixMonthCents,
              hasValueModel: l.hasValueModel,
            }
          : null,
      };
    }),
    totals: quote.totals,
    scenarios: quote.scenarios,
    scaleBps: quote.scaleBps,
    flag: quote.flag,
  };
}
