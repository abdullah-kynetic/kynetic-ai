// Offline tests for src/lead-store.js. Synthetic data only, temp folders only.
import './net-guard.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanLead, saveLead } from '../src/lead-store.js';
import { esc, renderPage } from '../src/render.js';
import { normalizeConfig } from '../src/config.js';
import { goodConfig } from './helpers.js';

const tmp = () => mkdtempSync(path.join(tmpdir(), 'rr-lead-'));
const lead = (over = {}) => ({ name: 'Test Person', phone: '555-0100', need: 'a crane', town: 'Laredo', page: '/site-a/', ...over });
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));

test('cleanLead keeps only the five known fields, trimmed', () => {
  const out = cleanLead(lead({ name: '  Pat  ', admin: true, __proto__: { x: 1 } }));
  assert.deepEqual(Object.keys(out).sort(), ['name', 'need', 'page', 'phone', 'town']);
  assert.equal(out.name, 'Pat');
});

test('cleanLead limits each field to 1000 characters', () => {
  const out = cleanLead(lead({ need: 'x'.repeat(5000) }));
  assert.equal(out.need.length, 1000);
});

test('cleanLead turns non-string values into empty text, then rejects a missing required field', () => {
  assert.throws(() => cleanLead(lead({ name: 42 })), /required/);
  assert.throws(() => cleanLead(lead({ phone: null })), /required/);
  assert.throws(() => cleanLead(lead({ need: ['a'] })), /required/);
  assert.throws(() => cleanLead(lead({ need: '   ' })), /required/);
  const out = cleanLead(lead({ town: 7, page: undefined }));
  assert.equal(out.town, '');
  assert.equal(out.page, '');
});

test('cleanLead rejects non-objects', () => {
  for (const bad of [null, undefined, 'text', 5]) assert.throws(() => cleanLead(bad), /object/);
});

test('saveLead creates the folder, writes a timestamped record and appends in order', () => {
  const file = path.join(tmp(), 'data', 'nested', 'leads.json');
  assert.equal(existsSync(file), false);
  saveLead(file, lead({ name: 'First' }));
  saveLead(file, lead({ name: 'Second' }));
  const all = read(file);
  assert.deepEqual(all.map((l) => l.name), ['First', 'Second']);
  assert.match(all[0].received_at, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  assert.ok(readFileSync(file, 'utf8').endsWith('\n'));
});

test('a rejected lead writes nothing', () => {
  const file = path.join(tmp(), 'leads.json');
  assert.throws(() => saveLead(file, { name: 'only a name' }));
  assert.equal(existsSync(file), false);
});

test('a lead with HTML markup is stored as plain text and renders as escaped text', () => {
  const file = path.join(tmp(), 'leads.json');
  const markup = '<script>alert(1)</script><img src=x onerror="steal()"> & "quotes" \'single\'';
  saveLead(file, lead({ name: markup, need: markup, town: markup }));
  const [saved] = read(file);
  // Storage keeps the exact text (it is data, not HTML).
  assert.equal(saved.need, markup);
  // Anything that shows a stored value as HTML must go through esc(); check the result is inert.
  for (const field of ['name', 'need', 'town']) {
    const shown = esc(saved[field]);
    assert.doesNotMatch(shown, /<|>/);
    assert.match(shown, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(shown, /&quot;quotes&quot; &#39;single&#39;/);
    assert.match(shown, /&amp;/);
  }
});

test('markup in the town value is escaped when the form prefill is rendered into a page', () => {
  const c = normalizeConfig(goodConfig());
  c.town = '<b onmouseover="x()">Laredo</b>';
  const html = renderPage(c);
  assert.doesNotMatch(html, /<b onmouseover/);
  assert.match(html, /value="&lt;b onmouseover=&quot;x\(\)&quot;&gt;Laredo&lt;\/b&gt;"/);
});

test('leads for two synthetic sites stay separate when each site has its own file', () => {
  const dir = tmp();
  const a = path.join(dir, 'site-a.json');
  const b = path.join(dir, 'site-b.json');
  saveLead(a, lead({ name: 'Ann', page: '/site-a/' }));
  saveLead(b, lead({ name: 'Bob', page: '/site-b/' }));
  saveLead(a, lead({ name: 'Cal', page: '/site-a/' }));
  assert.deepEqual(read(a).map((l) => l.name), ['Ann', 'Cal']);
  assert.deepEqual(read(b).map((l) => l.name), ['Bob']);
  assert.ok(read(a).every((l) => l.page === '/site-a/'));
  assert.ok(read(b).every((l) => l.page === '/site-b/'));
});

test('in one shared file, leads are told apart only by the page field and none are lost', () => {
  const file = path.join(tmp(), 'leads.local.json');
  saveLead(file, lead({ name: 'Ann', page: '/site-a/' }));
  saveLead(file, lead({ name: 'Bob', page: '/site-b/' }));
  const all = read(file);
  assert.equal(all.length, 2);
  assert.deepEqual(all.filter((l) => l.page === '/site-a/').map((l) => l.name), ['Ann']);
  assert.deepEqual(all.filter((l) => l.page === '/site-b/').map((l) => l.name), ['Bob']);
});

test('an unreadable existing file makes saveLead throw and the file is left untouched', () => {
  const dir = tmp();
  const file = path.join(dir, 'leads.json');
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, '{not json');
  assert.throws(() => saveLead(file, lead()));
  assert.equal(readFileSync(file, 'utf8'), '{not json');
});

test('saveLead makes no network call', () => {
  // net-guard.js makes fetch and non-local sockets throw; reaching here without a throw is the proof.
  saveLead(path.join(tmp(), 'l.json'), lead());
});
