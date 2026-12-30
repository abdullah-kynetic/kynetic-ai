import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { blocked } from './net-guard.js';

test('guard: fetch and non-local sockets fail the test run', async () => {
  assert.throws(() => fetch('https://example.com/'), /offline test/);
  assert.throws(() => net.connect({ host: 'example.com', port: 80 }), /offline test/);
  assert.ok(blocked.includes('fetch'));
  assert.ok(blocked.includes('example.com'));
});
