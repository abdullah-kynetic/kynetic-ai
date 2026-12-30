// Offline guard for the sample demo tests. Any real network attempt is recorded and fails the test.
import net from "node:net";
import { afterEach, beforeEach, vi } from "vitest";

export const networkAttempts: string[] = [];

export function installOfflineGuard(): void {
  beforeEach(() => {
    networkAttempts.length = 0;
    vi.stubGlobal("fetch", (...args: unknown[]) => {
      networkAttempts.push(`fetch ${String(args[0])}`);
      throw new Error("offline guard: unmocked fetch");
    });
    vi.spyOn(net.Socket.prototype, "connect").mockImplementation(function (
      ...args: unknown[]
    ) {
      networkAttempts.push(`socket ${JSON.stringify(args[0])}`);
      throw new Error("offline guard: unmocked socket");
    } as never);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (networkAttempts.length)
      throw new Error(`network attempts: ${networkAttempts.join(", ")}`);
  });
}
