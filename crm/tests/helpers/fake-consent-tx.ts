import type { Tx } from "@/server/db/client";
import {
  activities,
  consents,
  contacts,
  dncEntries,
  tenants,
} from "@/server/db/schema";

/**
 * In-memory stand-in for a drizzle transaction, for offline consent tests (KOS-120).
 * It returns the rows a test loads per table and ignores where/orderBy, so the SQL filtering and
 * ordering itself is NOT exercised here (that is covered by tests/integration/consent.test.ts).
 * Rows must be supplied already filtered and newest-first, as the real query would return them.
 */
export type FakeStore = {
  contacts?: Array<Partial<typeof contacts.$inferSelect>>;
  consents?: Array<Partial<typeof consents.$inferSelect>>;
  dncEntries?: Array<Partial<typeof dncEntries.$inferSelect>>;
  tenants?: Array<{ timezone: string | null }>;
  evidence?: Array<Record<string, unknown>>;
};

export function fakeTx(store: FakeStore = {}) {
  const inserts: Array<{ table: unknown; values: Record<string, unknown> }> =
    [];
  const executed: unknown[] = [];
  const rowsFor = (table: unknown): unknown[] => {
    if (table === contacts) return store.contacts ?? [];
    if (table === consents) return store.evidence ?? store.consents ?? [];
    if (table === dncEntries) return store.dncEntries ?? [];
    if (table === tenants) return store.tenants ?? [];
    throw new Error("fake tx: unexpected table");
  };
  const chain = (table: unknown) => {
    let max = Infinity;
    const c: Record<string, unknown> = {
      leftJoin: () => c,
      where: () => c,
      orderBy: () => c,
      limit: (n: number) => {
        max = n;
        return c;
      },
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
        Promise.resolve(rowsFor(table).slice(0, max)).then(ok, bad),
    };
    return c;
  };
  const tx = {
    select: () => ({ from: (table: unknown) => chain(table) }),
    insert: (table: unknown) => ({
      values: async (values: Record<string, unknown>) => {
        inserts.push({ table, values });
      },
    }),
    execute: async (q: unknown) => {
      executed.push(q);
      return [];
    },
  };
  return {
    tx: tx as unknown as Tx,
    inserts,
    executed,
    activityRows: () =>
      inserts.filter((i) => i.table === activities).map((i) => i.values),
  };
}

/** Synthetic contact. Phone numbers use the reserved 555-01xx range. */
export function syntheticContact(
  over: Partial<typeof contacts.$inferSelect> = {},
) {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    primaryPhoneE164: "+12025550101",
    phones: [] as string[],
    doNotCallAt: null,
    timezone: "America/Los_Angeles",
    address: { state: "CA" },
    ...over,
  } as typeof contacts.$inferSelect;
}

export function syntheticConsent(
  over: Partial<typeof consents.$inferSelect> = {},
) {
  return {
    id: "00000000-0000-4000-8000-0000000000c1",
    tenantId: "00000000-0000-4000-8000-0000000000a1",
    contactId: "00000000-0000-4000-8000-000000000001",
    channel: "phone_call",
    kind: "express_written",
    source: "web_form",
    capturedText: "I agree to be contacted. Synthetic wording.",
    capturedAt: "2026-12-01T18:00:00.000Z",
    revokedAt: null,
    ...over,
  } as typeof consents.$inferSelect;
}
