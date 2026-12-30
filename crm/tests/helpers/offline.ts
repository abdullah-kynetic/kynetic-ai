import { afterEach, beforeEach, vi } from "vitest";

// Makes any unmocked outbound network call fail the test. Postgres on localhost goes through
// the `postgres` driver's own socket, not these entry points, so database tests are unaffected.
export class NetworkBlockedError extends Error {
  constructor(what: string) {
    super(`Unmocked network call blocked in offline test: ${what}`);
  }
}

export function blockNetwork(): void {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        throw new NetworkBlockedError(`fetch ${String(input)}`);
      }),
    );
    vi.stubGlobal(
      "XMLHttpRequest",
      class {
        constructor() {
          throw new NetworkBlockedError("XMLHttpRequest");
        }
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
}
