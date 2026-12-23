import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, type Db } from '../db/client';
import { pgCode } from '../db/pg-error';
import { AppError } from '../errors';
import { withPlatform, type PlatformContext } from '../tenancy';
import { parseInput, uuidSchema } from '../validation';

// SPEC-PH-01 (S1-18). Phase 1, 2 or 3 per client and per system. Phase 1 is the money-back systems and is
// never paused without the owner (a Kynetic admin); Phase 2 and 3 systems can be paused by admin or VA.
export const PHASES = [1, 2, 3] as const;
export type Phase = (typeof PHASES)[number];
const phaseSchema = z.number().int().min(1).max(3);
const keySchema = z.string().regex(/^[a-z0-9_]{1,60}$/);

export type SystemPhase = { key: string; phase: Phase; paused: boolean };

/** Pure rule, mirrored by the database function: who may pause or resume a system of this phase. */
export function canPauseSystem(role: 'admin' | 'va', phase: Phase): boolean {
  return role === 'admin' || phase !== 1;
}

function mapError(err: unknown): unknown {
  switch (pgCode(err)) {
    case '42501':
      return new AppError('FORBIDDEN', { cause: err });
    case 'P0002':
      return new AppError('NOT_FOUND', { cause: err });
    case '22023':
    case '23514':
      return new AppError('VALIDATION_FAILED', { cause: err });
    default:
      return err;
  }
}

async function run<T>(
  ctx: PlatformContext,
  opts: { db?: Db },
  fn: (tx: Parameters<Parameters<typeof withPlatform>[1]>[0]) => Promise<T>
): Promise<T> {
  try {
    return await withPlatform(ctx, fn, { db: opts.db ?? getDb() });
  } catch (err) {
    throw mapError(err);
  }
}

/** The client's phase; a client with no row is in Phase 1. */
export async function getClientPhase(
  ctx: PlatformContext,
  tenantId: string,
  opts: { db?: Db } = {}
): Promise<Phase> {
  parseInput(uuidSchema, tenantId);
  const rows = await run(ctx, opts, (tx) =>
    tx.execute<{ p: number }>(sql`select admin_client_phase_get(${tenantId}::uuid) as p`)
  );
  return Array.from(rows)[0]!.p as Phase;
}

/** Admin only. */
export async function setClientPhase(
  ctx: PlatformContext,
  tenantId: string,
  phase: unknown,
  opts: { db?: Db } = {}
): Promise<void> {
  parseInput(uuidSchema, tenantId);
  const p = parseInput(phaseSchema, phase);
  await run(ctx, opts, (tx) =>
    tx.execute(sql`select admin_client_phase_set(${tenantId}::uuid, ${p})`)
  );
}

export async function listSystemPhases(
  ctx: PlatformContext,
  tenantId: string,
  opts: { db?: Db } = {}
): Promise<SystemPhase[]> {
  parseInput(uuidSchema, tenantId);
  const rows = await run(ctx, opts, (tx) =>
    tx.execute<{ system_key: string; phase: number; paused_at: string | null }>(
      sql`select * from admin_list_system_phases(${tenantId}::uuid)`
    )
  );
  return Array.from(rows).map((r) => ({
    key: r.system_key,
    phase: r.phase as Phase,
    paused: r.paused_at !== null
  }));
}

/** Admin only. */
export async function setSystemPhase(
  ctx: PlatformContext,
  tenantId: string,
  key: string,
  phase: unknown,
  opts: { db?: Db } = {}
): Promise<void> {
  parseInput(uuidSchema, tenantId);
  const k = parseInput(keySchema, key);
  const p = parseInput(phaseSchema, phase);
  await run(ctx, opts, (tx) =>
    tx.execute(sql`select admin_system_phase_set(${tenantId}::uuid, ${k}, ${p})`)
  );
}

/** Pause or resume a system. Phase 1 needs an admin; Phase 2 and 3 accept admin or VA. */
export async function setSystemPaused(
  ctx: PlatformContext,
  tenantId: string,
  key: string,
  paused: boolean,
  opts: { db?: Db } = {}
): Promise<void> {
  parseInput(uuidSchema, tenantId);
  const k = parseInput(keySchema, key);
  await run(ctx, opts, (tx) =>
    tx.execute(sql`select admin_system_pause(${tenantId}::uuid, ${k}, ${paused})`)
  );
}
