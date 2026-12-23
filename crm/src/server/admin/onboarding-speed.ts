import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Db } from '../db/client';
import { pgCode } from '../db/pg-error';
import {
  summarizeClients,
  summarizeSystems,
  type ClientSpeed,
  type SystemSpeed
} from '../agency/onboarding-speed';
import { AppError } from '../errors';
import { withPlatform, type PlatformContext } from '../tenancy';
import { parseInput, uuidSchema } from '../validation';

export const signedOnSchema = z.strictObject({
  signedOn: z.iso.date().nullable()
});

function mapError(err: unknown): unknown {
  switch (pgCode(err)) {
    case '42501':
      return new AppError('FORBIDDEN', { cause: err });
    case 'P0002':
      return new AppError('NOT_FOUND', { cause: err });
    default:
      return err;
  }
}

/** Staff view: days from signing to go-live per client and the agency average. */
export async function getAgencyOnboardingSpeed(
  ctx: PlatformContext,
  opts: { db?: Db } = {}
): Promise<{
  clients: ClientSpeed[];
  measured: number;
  averageDays: number | null;
}> {
  try {
    const rows = await withPlatform(
      ctx,
      (tx) =>
        tx.execute<{
          tenant_id: string;
          name: string;
          signed_on: string | null;
          go_live_on: string | null;
        }>(sql`select * from admin_onboarding_speed_clients()`),
      { db: opts.db ?? getDb() }
    );
    return summarizeClients(
      Array.from(rows).map((r) => ({
        tenantId: r.tenant_id,
        name: r.name,
        signedOn: r.signed_on,
        goLiveOn: r.go_live_on
      }))
    );
  } catch (err) {
    throw mapError(err);
  }
}

/** Staff view for one client: its own speed plus each system's days from the same signing date. */
export async function getClientOnboardingSpeed(
  ctx: PlatformContext,
  tenantId: string,
  opts: { db?: Db } = {}
): Promise<{ client: ClientSpeed | null; systems: SystemSpeed[] }> {
  parseInput(uuidSchema, tenantId);
  const { clients } = await getAgencyOnboardingSpeed(ctx, opts);
  const client = clients.find((c) => c.tenantId === tenantId) ?? null;
  try {
    const rows = await withPlatform(
      ctx,
      (tx) =>
        tx.execute<{
          system_key: string;
          name: string;
          stage: string;
          live_on: string | null;
        }>(sql`select * from admin_onboarding_speed_systems(${tenantId}::uuid)`),
      { db: opts.db ?? getDb() }
    );
    return {
      client,
      systems: summarizeSystems(
        client?.signedOn ?? null,
        Array.from(rows).map((r) => ({
          key: r.system_key,
          name: r.name,
          stage: r.stage,
          liveOn: r.live_on
        }))
      )
    };
  } catch (err) {
    throw mapError(err);
  }
}

/** Admin only. Sets or clears the signing date that starts the onboarding-speed count. */
export async function setClientSignedOn(
  ctx: PlatformContext,
  tenantId: string,
  input: unknown,
  opts: { db?: Db } = {}
): Promise<void> {
  parseInput(uuidSchema, tenantId);
  const v = parseInput(signedOnSchema, input);
  try {
    await withPlatform(
      ctx,
      (tx) =>
        tx.execute(
          sql`select admin_onboarding_speed_set_signed(${tenantId}::uuid, ${v.signedOn}::date)`
        ),
      { db: opts.db ?? getDb() }
    );
  } catch (err) {
    throw mapError(err);
  }
}
