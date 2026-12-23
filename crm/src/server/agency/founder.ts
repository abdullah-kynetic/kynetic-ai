import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { StaffCaller } from '../admin/users';
import { audit } from '../audit';
import type { Db } from '../db/client';
import { AppError } from '../errors';
import { parseInput } from '../validation';
import { inAgency } from './index';

// SPEC-PR-02. The percent and the slot count are the S1-10 pricing settings; this file holds neither.
type Options = { db?: Db };

const claimInput = z.strictObject({ clientTenantId: z.uuid() });
const priceInput = z.strictObject({
  clientTenantId: z.uuid(),
  setupCents: z.number().int().min(0).max(100_000_000),
  monthlyCents: z.number().int().min(0).max(100_000_000)
});

export type FounderClaim = {
  founder: boolean;
  percent: number;
  slot: number | null;
};
export type FounderStatus = {
  isFounder: boolean;
  percent: number;
  claimedAt: string | null;
  releasedAt: string | null;
};
export type FounderRow = {
  clientTenantId: string | null;
  claimedAt: string;
  releasedAt: string | null;
};

/** Whole-cent discount: price after taking `percent` off. */
export function applyFounderPercent(cents: number, percent: number): number {
  return Math.round((cents * (100 - percent)) / 100);
}

function requireAdmin(caller: StaffCaller) {
  if (caller.kyneticRole !== 'admin') throw new AppError('FORBIDDEN');
}

type SettingsRow = {
  founder_percent: number;
  founder_slots: number;
  founder_slot_returns_on_cancel: boolean;
};
type FounderDbRow = {
  id: string;
  client_tenant_id: string | null;
  claimed_at: string;
  released_at: string | null;
};

const isFkViolation = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === '23503' || err?.cause?.code === '23503';
};

/** Locks and returns the settings row (created from the database defaults on first use). */
async function lockSettings(tx: Parameters<Parameters<typeof inAgency>[1]>[0], tenantId: string) {
  await tx.execute(
    sql`insert into pricing_settings(tenant_id) values(${tenantId}) on conflict(tenant_id) do nothing`
  );
  const [row] = await tx.execute<SettingsRow>(
    sql`select founder_percent, founder_slots, founder_slot_returns_on_cancel from pricing_settings where tenant_id=${tenantId} for update`
  );
  return row!;
}

/** Gives the client a founder slot if one is free. Safe to call again for the same client. */
export async function claimFounderSlot(
  caller: StaffCaller,
  raw: unknown,
  opts: Options = {}
): Promise<FounderClaim> {
  requireAdmin(caller);
  const { clientTenantId } = parseInput(claimInput, raw);
  return inAgency(
    caller,
    async (tx, tenantId) => {
      const s = await lockSettings(tx, tenantId);
      const [existing] = await tx.execute<FounderDbRow>(
        sql`select id, client_tenant_id, claimed_at, released_at from founder_clients where tenant_id=${tenantId} and client_tenant_id=${clientTenantId}`
      );
      const rows = await tx.execute<FounderDbRow>(
        sql`select id, client_tenant_id, claimed_at, released_at from founder_clients where tenant_id=${tenantId} order by claimed_at, id`
      );
      if (existing) {
        const slot = rows.findIndex((r) => r.id === existing.id) + 1;
        return existing.released_at
          ? { founder: false, percent: 0, slot: null }
          : { founder: true, percent: s.founder_percent, slot };
      }
      const used = s.founder_slot_returns_on_cancel
        ? rows.filter((r) => !r.released_at).length
        : rows.length;
      const full = used >= s.founder_slots;
      // The insert runs even when no slot is free, inside a savepoint that is rolled back, so an
      // unknown client id is NOT_FOUND either way.
      class NoSlot extends Error {}
      try {
        await tx.transaction(async (sp) => {
          await sp.execute(
            sql`insert into founder_clients(tenant_id, client_tenant_id, claimed_by) values(${tenantId}, ${clientTenantId}, ${caller.id})`
          );
          if (full) throw new NoSlot();
        });
      } catch (e) {
        if (e instanceof NoSlot) return { founder: false, percent: 0, slot: null };
        if (isFkViolation(e)) throw new AppError('NOT_FOUND');
        throw e;
      }
      await audit(tx, {
        action: 'founder.claim',
        entity: 'founder_client',
        entityId: clientTenantId,
        after: { percent: s.founder_percent, slot: rows.length + 1 }
      });
      return {
        founder: true,
        percent: s.founder_percent,
        slot: rows.length + 1
      };
    },
    opts
  );
}

export async function getFounderStatus(
  caller: StaffCaller,
  clientTenantId: string,
  opts: Options = {}
): Promise<FounderStatus> {
  requireAdmin(caller);
  const id = parseInput(z.uuid(), clientTenantId);
  return inAgency(
    caller,
    async (tx, tenantId) => {
      const s = await lockSettings(tx, tenantId);
      const [row] = await tx.execute<FounderDbRow>(
        sql`select id, client_tenant_id, claimed_at, released_at from founder_clients where tenant_id=${tenantId} and client_tenant_id=${id}`
      );
      const active = !!row && !row.released_at;
      return {
        isFounder: active,
        percent: active ? s.founder_percent : 0,
        claimedAt: row ? String(row.claimed_at) : null,
        releasedAt: row?.released_at ? String(row.released_at) : null
      };
    },
    opts
  );
}

export async function listFounders(caller: StaffCaller, opts: Options = {}): Promise<FounderRow[]> {
  requireAdmin(caller);
  return inAgency(
    caller,
    async (tx, tenantId) =>
      (
        await tx.execute<FounderDbRow>(
          sql`select id, client_tenant_id, claimed_at, released_at from founder_clients where tenant_id=${tenantId} order by claimed_at, id`
        )
      ).map((r) => ({
        clientTenantId: r.client_tenant_id,
        claimedAt: String(r.claimed_at),
        releasedAt: r.released_at ? String(r.released_at) : null
      })),
    opts
  );
}

/** Prices one system for a client. A current founder gets the discount on setup and monthly, every time. */
export async function founderPriceFor(
  caller: StaffCaller,
  raw: unknown,
  opts: Options = {}
): Promise<{
  founder: boolean;
  percent: number;
  setupCents: number;
  monthlyCents: number;
}> {
  requireAdmin(caller);
  const { clientTenantId, setupCents, monthlyCents } = parseInput(priceInput, raw);
  const status = await getFounderStatus(caller, clientTenantId, opts);
  return {
    founder: status.isFounder,
    percent: status.percent,
    setupCents: applyFounderPercent(setupCents, status.percent),
    monthlyCents: applyFounderPercent(monthlyCents, status.percent)
  };
}

/** Ends the lock when the client cancels. The slot returns to the pool only if the setting says so. */
export async function releaseFounderLock(
  caller: StaffCaller,
  raw: unknown,
  opts: Options = {}
): Promise<{ released: boolean; slotReturned: boolean }> {
  requireAdmin(caller);
  const { clientTenantId } = parseInput(claimInput, raw);
  return inAgency(
    caller,
    async (tx, tenantId) => {
      const s = await lockSettings(tx, tenantId);
      const updated = await tx.execute<{ id: string }>(
        sql`update founder_clients set released_at=now(), released_by=${caller.id} where tenant_id=${tenantId} and client_tenant_id=${clientTenantId} and released_at is null returning id`
      );
      if (!updated[0]) return { released: false, slotReturned: false };
      await audit(tx, {
        action: 'founder.release',
        entity: 'founder_client',
        entityId: clientTenantId,
        after: { slotReturned: s.founder_slot_returns_on_cancel }
      });
      return { released: true, slotReturned: s.founder_slot_returns_on_cancel };
    },
    opts
  );
}
