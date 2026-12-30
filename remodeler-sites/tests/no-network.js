// Offline guard. Import (or preload with --import) so any attempt to open a network connection fails the test.
// Covers fetch, http(s).request/get, net sockets and DNS lookups. Attempts are recorded in networkAttempts.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import dns from 'node:dns';

/** @type {string[]} */
export const networkAttempts = [];

/** @param {string} what */
function blocked(what) {
  networkAttempts.push(what);
  return new Error(`network call blocked in offline tests: ${what}`);
}

const g = /** @type {any} */ (globalThis);
g.fetch = (/** @type {any} */ input) => {
  throw blocked(`fetch ${typeof input === 'string' ? input : String(input && input.url)}`);
};
for (const [name, mod] of /** @type {Array<[string, any]>} */ ([['http', http], ['https', https]])) {
  for (const fn of ['request', 'get']) {
    mod[fn] = () => { throw blocked(`${name}.${fn}`); };
  }
}
/** @type {any} */ (net).connect = () => { throw blocked('net.connect'); };
/** @type {any} */ (net).createConnection = () => { throw blocked('net.createConnection'); };
/** @type {any} */ (net.Socket.prototype).connect = () => { throw blocked('net.Socket.connect'); };
for (const fn of ['lookup', 'resolve', 'resolve4', 'resolve6']) {
  /** @type {any} */ (dns)[fn] = () => { throw blocked(`dns.${fn}`); };
}

export function clearNetworkAttempts() {
  networkAttempts.length = 0;
}
