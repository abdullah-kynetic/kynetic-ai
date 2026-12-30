import { vi } from "vitest";

/**
 * Offline helpers for the Command Center tests. Nothing here opens a socket, reads .env or touches a
 * database. Every user, token and row is synthetic.
 */

/** Any call to fetch fails the test. Install in beforeEach, check in afterEach. */
export function blockNetwork() {
  const fetchSpy = vi.fn(async () => {
    throw new Error(
      "UNMOCKED NETWORK CALL: fetch was called in an offline test",
    );
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

/**
 * A chainable stand-in for a drizzle transaction. Each awaited query (select, insert, update, delete
 * or execute chain) resolves to the next entry of `results`, in call order. Entries consumed are
 * recorded in `calls` so a test can see what ran.
 */
export function fakeTx(results: unknown[]) {
  const queue = [...results];
  const calls: string[] = [];
  const next = () => (queue.length ? queue.shift() : []);
  const chain = (name: string): unknown => {
    const handler: ProxyHandler<object> = {
      get(_t, prop) {
        if (prop === "then") {
          const value = next();
          calls.push(name);
          return (resolve: (v: unknown) => void) => resolve(value);
        }
        return () => new Proxy({}, handler);
      },
    };
    return new Proxy({}, handler);
  };
  const tx = {
    select: () => chain("select"),
    insert: () => chain("insert"),
    update: () => chain("update"),
    delete: () => chain("delete"),
    execute: () => chain("execute"),
  };
  return { tx: tx as never, calls, remaining: () => queue.length };
}

export const ADMIN = {
  id: "00000000-0000-4000-8000-0000000000a1",
  kyneticRole: "admin" as const,
};
export const VA = {
  id: "00000000-0000-4000-8000-0000000000b2",
  kyneticRole: "va" as const,
};
/** A client-side user: no Kynetic staff role at all. */
export const CLIENT = {
  id: "00000000-0000-4000-8000-0000000000c3",
  kyneticRole: null,
};
export const TENANT = "00000000-0000-4000-8000-0000000000d4";
export const TASK_ID = "00000000-0000-4000-8000-0000000000e5";

export function taskRow(over: Record<string, unknown> = {}) {
  return {
    id: TASK_ID,
    tenantId: TENANT,
    title: "Synthetic task",
    notes: "synthetic notes",
    horizon: "today",
    dueOn: "2026-12-24",
    priority: "normal",
    ownerKind: "me",
    ownerAgent: null,
    linkKind: null,
    linkId: null,
    linkLabel: null,
    status: "open",
    doneAt: null,
    doneByLabel: null,
    templateId: null,
    sortOrder: 1,
    createdByLabel: "Synthetic Admin",
    createdAt: "2026-12-20T12:00:00.000Z",
    deletedAt: null,
    ...over,
  };
}
