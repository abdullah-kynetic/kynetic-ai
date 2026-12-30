import net from 'node:net';
import { afterAll, beforeAll, vi } from 'vitest';

// Offline guard (KOS-187): any fetch, and any socket to a non-loopback host, fails the test.
// Loopback and unix sockets stay open because integration tests talk to a local throwaway Postgres.
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '::ffff:127.0.0.1', '0.0.0.0']);

export const blockedNetworkCalls: string[] = [];

export function installNoNetworkGuard(): void {
  beforeAll(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const target = String(input instanceof Request ? input.url : input);
        blockedNetworkCalls.push(`fetch ${target}`);
        throw new Error(`Offline test: unmocked fetch to ${target}`);
      })
    );
    const original = net.Socket.prototype.connect;
    vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(function (
      this: net.Socket,
      ...args: unknown[]
    ) {
      // net.connect hands connect() one array: [options, callback].
      const flat = Array.isArray(args[0]) ? (args[0] as unknown[]) : args;
      const first = flat[0] as { host?: string; path?: string } | number | string | undefined;
      const host =
        typeof first === 'object' && first !== null
          ? (first.host ?? (first.path ? 'unix' : 'localhost'))
          : typeof flat[1] === 'string'
            ? flat[1]
            : typeof first === 'string'
              ? 'unix'
              : 'localhost';
      if (host !== 'unix' && !LOOPBACK.has(host)) {
        blockedNetworkCalls.push(`socket ${host}`);
        throw new Error(`Offline test: unmocked network connection to ${host}`);
      }
      return (original as (...a: unknown[]) => net.Socket).apply(this, args);
    } as never);
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
}
