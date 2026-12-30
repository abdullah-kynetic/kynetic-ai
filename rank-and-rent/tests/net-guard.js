// Offline guard. Import this first in a test file (or preload it with --import in a child process).
// Any outbound network call that is not to the local machine throws, so a test that reaches the
// internet fails instead of passing quietly.
import net from 'node:net';

const LOCAL = new Set(['127.0.0.1', 'localhost', '::1']);

/** @type {string[]} */
export const blocked = [];

globalThis.fetch = () => {
  blocked.push('fetch');
  throw new Error('offline test: fetch is blocked');
};

const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // net.connect() passes the normalized form [options, callback] as the only argument.
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = first && typeof first === 'object' ? first.host || 'localhost' : args[1] || 'localhost';
  const isPipe = first && typeof first === 'object' && 'path' in first;
  if (!isPipe && !LOCAL.has(String(host))) {
    blocked.push(String(host));
    throw new Error(`offline test: connection to ${host} is blocked`);
  }
  return /** @type {Function} */ (realConnect).apply(this, args);
};
