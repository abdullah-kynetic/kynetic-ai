import { vi } from 'vitest';

const boom = (what: string) => () => {
  throw new Error(`Unmocked network call attempted: ${what}`);
};

/** Fails any test that attempts a real network call. Call in beforeEach; undo with vi.unstubAllGlobals(). */
export function blockNetwork() {
  vi.stubGlobal('fetch', boom('fetch'));
  vi.stubGlobal('WebSocket', boom('WebSocket'));
  vi.stubGlobal('XMLHttpRequest', boom('XMLHttpRequest'));
}
