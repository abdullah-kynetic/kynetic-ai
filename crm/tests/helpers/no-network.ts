import http from 'node:http';
import https from 'node:https';
import { vi } from 'vitest';

/**
 * Makes any unmocked outbound HTTP(S) call fail the test (KOS-173). `fetch`, `http.request/get` and
 * `https.request/get` throw. Loopback sockets (the local test Postgres) are not HTTP, so they stay
 * open. Call in `beforeAll`; call the returned function in `afterAll`.
 */
export function blockNetwork(): { calls: string[]; restore: () => void } {
  const calls: string[] = [];
  const deny = (what: string) => () => {
    calls.push(what);
    throw new Error(`Unmocked network call blocked: ${what}`);
  };
  const spies = [
    vi.spyOn(globalThis, 'fetch').mockImplementation(deny('fetch') as never),
    vi.spyOn(http, 'request').mockImplementation(deny('http.request') as never),
    vi.spyOn(http, 'get').mockImplementation(deny('http.get') as never),
    vi.spyOn(https, 'request').mockImplementation(deny('https.request') as never),
    vi.spyOn(https, 'get').mockImplementation(deny('https.get') as never)
  ];
  return { calls, restore: () => spies.forEach((s) => s.mockRestore()) };
}
