import net from "node:net";
import dns from "node:dns";

// Fails any test that tries a real network call. Loopback is allowed so a local test Postgres still works.
// Install in beforeAll, call the returned function in afterAll. Reads `attempts` to assert none were made.

const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0", ""]);
export type NetworkGuard = { attempts: string[]; restore: () => void };

export function installNoNetwork(): NetworkGuard {
  const attempts: string[] = [];
  const realFetch = globalThis.fetch;
  const realConnect = net.Socket.prototype.connect;
  const realLookup = dns.lookup;

  const isLocal = (host: unknown) => LOCAL.has(String(host ?? ""));
  globalThis.fetch = (async (input: unknown) => {
    const url =
      typeof input === "string"
        ? input
        : ((input as Request)?.url ?? String(input));
    attempts.push(`fetch ${url}`);
    throw new Error(`Unmocked network call blocked: fetch ${url}`);
  }) as typeof fetch;
  net.Socket.prototype.connect = function (
    this: net.Socket,
    ...args: unknown[]
  ) {
    const first = args[0] as
      { host?: string; path?: string; port?: number } | number | string;
    const host =
      typeof first === "object" && first !== null
        ? (first.host ?? (first.path ? "" : "localhost"))
        : typeof first === "number"
          ? ((args[1] as string) ?? "localhost")
          : "";
    if (!isLocal(host)) {
      attempts.push(`connect ${String(host)}`);
      throw new Error(`Unmocked network call blocked: connect ${String(host)}`);
    }
    return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args);
  } as typeof net.Socket.prototype.connect;
  (dns as { lookup: unknown }).lookup = ((host: string, ...rest: unknown[]) => {
    if (!isLocal(host)) {
      attempts.push(`dns ${host}`);
      throw new Error(`Unmocked network call blocked: dns ${host}`);
    }
    return (realLookup as (...a: unknown[]) => unknown)(host, ...rest);
  }) as typeof dns.lookup;

  return {
    attempts,
    restore: () => {
      globalThis.fetch = realFetch;
      net.Socket.prototype.connect = realConnect;
      (dns as { lookup: unknown }).lookup = realLookup;
    },
  };
}
