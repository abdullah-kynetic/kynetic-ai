import { sql } from "drizzle-orm";
import { audit } from "../audit";
import type { Db } from "../db/client";
import { AppError } from "../errors";
import { withPlatform, type PlatformContext } from "../tenancy";

export type TerritoryRow = {
  id: string;
  tenantId: string;
  tenantName: string;
  niche: string;
  label: string | null;
  centerLat: number;
  centerLng: number;
  status: "active" | "pending_ruling" | "released";
  borderlineNeighbors: { tenant_id: string; distance_miles: number }[];
  rulingNote: string | null;
  releasedAt: string | null;
  releaseReason: string | null;
};

export type ClaimResult = {
  outcome: "claimed" | "borderline" | "conflict";
  territoryId: string | null;
  neighbors: { tenant_id: string; distance_miles: number }[];
};

function mapError(error: unknown): never {
  const message = String(
    (error as { cause?: { message?: string }; message?: string })?.cause
      ?.message ?? (error as Error).message,
  );
  if (message.includes("admin only") || message.includes("staff only"))
    throw new AppError("FORBIDDEN", {
      message: "Only Kynetic staff can manage territories.",
    });
  if (
    message.includes("invalid") ||
    message.includes("violates check constraint")
  )
    throw new AppError("VALIDATION_FAILED", {
      message: "Check the niche and coordinates.",
    });
  if (
    message.includes("client not found") ||
    message.includes("territory not found")
  )
    throw new AppError("NOT_FOUND");
  if (message.includes("already holds") || message.includes("not pending"))
    throw new AppError("CONFLICT", {
      message: "That client already holds this territory.",
    });
  throw error;
}

/** Staff enter the coordinates of the center of the service area; the database applies the rules. */
export async function claimTerritory(
  ctx: PlatformContext,
  input: {
    tenantId: string;
    niche: string;
    lat: number;
    lng: number;
    label?: string;
  },
  opts: { db?: Db } = {},
): Promise<ClaimResult> {
  try {
    return await withPlatform(
      ctx,
      async (tx) => {
        const rows = Array.from(
          await tx.execute<{
            territory_id: string | null;
            outcome: string;
            conflicts: unknown;
          }>(
            sql`select * from admin_territory_claim(${input.tenantId}::uuid, ${input.niche}, ${input.lat}::numeric, ${input.lng}::numeric, ${input.label ?? null})`,
          ),
        );
        const r = rows[0]!;
        const result: ClaimResult = {
          outcome: r.outcome as ClaimResult["outcome"],
          territoryId: r.territory_id,
          neighbors: (r.conflicts ?? []) as ClaimResult["neighbors"],
        };
        await audit(tx, {
          action: `territory.${result.outcome}`,
          entity: "territory",
          entityId: result.territoryId ?? input.tenantId,
          before: null,
          after: {
            niche: input.niche.toLowerCase(),
            neighbors: result.neighbors.length,
          },
        });
        return result;
      },
      opts,
    );
  } catch (e) {
    mapError(e);
  }
}

/** Abdullah (admin) rules on a borderline claim. */
export async function ruleOnTerritory(
  ctx: PlatformContext,
  id: string,
  decision: "allow" | "refuse",
  note: string,
  opts: { db?: Db } = {},
): Promise<"active" | "released"> {
  try {
    return await withPlatform(
      ctx,
      async (tx) => {
        const rows = Array.from(
          await tx.execute<{ s: string }>(
            sql`select admin_territory_rule(${id}::uuid, ${decision}, ${note}) as s`,
          ),
        );
        const status = rows[0]!.s as "active" | "released";
        await audit(tx, {
          action: "territory.ruling",
          entity: "territory",
          entityId: id,
          before: { status: "pending_ruling" },
          after: { status, decision },
        });
        return status;
      },
      opts,
    );
  } catch (e) {
    mapError(e);
  }
}

export async function releaseTerritory(
  ctx: PlatformContext,
  tenantId: string,
  reason: string,
  opts: { db?: Db } = {},
): Promise<number> {
  try {
    return await withPlatform(
      ctx,
      async (tx) => {
        const rows = Array.from(
          await tx.execute<{ n: number }>(
            sql`select admin_territory_release(${tenantId}::uuid, ${reason}) as n`,
          ),
        );
        const n = Number(rows[0]!.n);
        await audit(tx, {
          action: "territory.release",
          entity: "territory",
          entityId: tenantId,
          before: null,
          after: { released: n, reason },
        });
        return n;
      },
      opts,
    );
  } catch (e) {
    mapError(e);
  }
}

export async function listTerritories(
  ctx: PlatformContext,
  opts: { db?: Db } = {},
): Promise<TerritoryRow[]> {
  try {
    return await withPlatform(
      ctx,
      async (tx) => {
        const rows = Array.from(
          await tx.execute<Record<string, unknown>>(
            sql`select * from admin_territory_list()`,
          ),
        );
        return rows.map((r) => ({
          id: String(r.id),
          tenantId: String(r.tenant_id),
          tenantName: String(r.tenant_name),
          niche: String(r.niche),
          label: (r.label as string | null) ?? null,
          centerLat: Number(r.center_lat),
          centerLng: Number(r.center_lng),
          status: r.status as TerritoryRow["status"],
          borderlineNeighbors: (r.borderline_neighbors ??
            []) as TerritoryRow["borderlineNeighbors"],
          rulingNote: (r.ruling_note as string | null) ?? null,
          releasedAt: r.released_at ? String(r.released_at) : null,
          releaseReason: (r.release_reason as string | null) ?? null,
        }));
      },
      opts,
    );
  } catch (e) {
    mapError(e);
  }
}

export async function getTerritorySettings(
  ctx: PlatformContext,
  opts: { db?: Db } = {},
) {
  return withPlatform(
    ctx,
    async (tx) => {
      const r = Array.from(
        await tx.execute<{
          radius_miles: string;
          borderline_margin_miles: string;
        }>(sql`select * from admin_territory_settings_get()`),
      )[0]!;
      return {
        radiusMiles: Number(r.radius_miles),
        borderlineMarginMiles: Number(r.borderline_margin_miles),
      };
    },
    opts,
  ).catch(mapError);
}

export async function saveTerritorySettings(
  ctx: PlatformContext,
  input: { radiusMiles: number; borderlineMarginMiles: number },
  opts: { db?: Db } = {},
): Promise<void> {
  try {
    await withPlatform(
      ctx,
      async (tx) => {
        await tx.execute(
          sql`select admin_territory_settings_set(${input.radiusMiles}::numeric, ${input.borderlineMarginMiles}::numeric)`,
        );
        await audit(tx, {
          action: "territory.settings",
          entity: "territory_settings",
          entityId: ctx.userId,
          before: null,
          after: input,
        });
      },
      opts,
    );
  } catch (e) {
    mapError(e);
  }
}
