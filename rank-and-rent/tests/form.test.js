// Runs the page's real inline script against a tiny fake DOM to prove what the form sends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildAll } from '../src/build.js';
import { saveLead, cleanLead } from '../src/lead-store.js';
import { goodConfig, tempSites } from './helpers.js';

/** @param {Record<string, string|undefined>} env */
function pageHtml(env) {
  const { dir, out } = tempSites({ 's.json': goodConfig() });
  assert.ok(buildAll({ sitesDir: dir, outDir: out, env }).ok);
  return readFileSync(path.join(out, 's', 'index.html'), 'utf8');
}

/** Run the page script. Returns what the fake fetch received and the result text. */
async function submit(html) {
  const script = (html.match(/<script>(?!\{)(.*?)<\/script>\s*<\/body>/s) || [])[1];
  const attrs = Object.fromEntries([...(html.match(/<form id="lead-form"[^>]*>/) || [''])[0].matchAll(/data-([a-z-]+)="([^"]*)"/g)].map((m) => [m[1], m[2].replace(/&amp;/g, '&')]));
  /** @type {Array<{url: string}>} */
  const calls = [];
  const result = { textContent: '', hidden: true };
  /** @type {Function} */
  let handler = () => {};
  const form = {
    getAttribute: (/** @type {string} */ n) => attrs[n.replace('data-', '')] ?? null,
    addEventListener: (_e, fn) => { handler = fn; },
    reset() {},
  };
  const ctx = {
    document: { getElementById: (id) => (id === 'lead-form' ? form : result) },
    FormData: class { forEach(cb) { cb('Pat', 'name'); cb('9565550101', 'phone'); } },
    location: { pathname: '/' },
    fetch: (url) => { calls.push({ url }); return Promise.resolve({ ok: true }); },
  };
  vm.runInNewContext(script, ctx);
  handler({ preventDefault() {} });
  await new Promise((r) => setTimeout(r, 10));
  return { calls, result };
}

test('webhook off by default: submitting shows a message and calls fetch zero times', async () => {
  const { calls, result } = await submit(pageHtml({}));
  assert.equal(calls.length, 0);
  assert.equal(result.hidden, false);
  assert.match(result.textContent, /nothing was sent/);
  assert.match(result.textContent, /\(555\)|\(956\) 555-0100/);
});

test('webhook set but not switched on: still nothing is sent', async () => {
  const { calls } = await submit(pageHtml({ RR_FORM_ENDPOINT: 'https://hooks.example/x' }));
  assert.equal(calls.length, 0);
});

test('webhook switched on: exactly one post to that URL', async () => {
  const { calls, result } = await submit(pageHtml({ RR_FORM_ENABLED: '1', RR_FORM_ENDPOINT: 'https://hooks.example/x' }));
  assert.deepEqual(calls, [{ url: 'https://hooks.example/x' }]);
  assert.match(result.textContent, /request was sent/);
});

test('page script has no calls to any other URL', () => {
  const html = pageHtml({});
  const script = (html.match(/<script>(?!\{)(.*?)<\/script>\s*<\/body>/s) || [])[1];
  assert.doesNotMatch(script, /https?:\/\//);
  assert.doesNotMatch(script, /XMLHttpRequest|sendBeacon|WebSocket|mailto:|sms:/);
});

test('local lead store writes only known fields to the file it is given', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'rr-leads-')), 'data', 'leads.json');
  assert.equal(existsSync(file), false);
  saveLead(file, { name: ' Pat ', phone: '9565550101', need: 'a lift', town: 'Laredo', page: '/x/', extra: 'drop me' });
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name, 'Pat');
  assert.equal(saved[0].extra, undefined);
  assert.throws(() => cleanLead({ name: 'x' }));
  assert.throws(() => cleanLead(null));
});
