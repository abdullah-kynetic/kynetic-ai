// Offline tests for src/preview.js. The server runs in a child process from a temp copy of src/,
// so its data/ and dist/ folders are temp folders, never the repo's. Local loopback only.
import './net-guard.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const guard = path.join(here, 'net-guard.js');
const children = [];

/** Start preview.js from a temp copy. Returns { port, root, stop }. */
async function startPreview({ collect }) {
  const root = mkdtempSync(path.join(tmpdir(), 'rr-prev-'));
  cpSync(path.join(here, '..', 'src'), path.join(root, 'src'), { recursive: true });
  mkdirSync(path.join(root, 'dist', 'site-a'), { recursive: true });
  mkdirSync(path.join(root, 'dist', 'site-b'), { recursive: true });
  writeFileSync(path.join(root, 'dist', 'site-a', 'index.html'), '<h1>A</h1>');
  writeFileSync(path.join(root, 'dist', 'site-a', 'robots.txt'), 'User-agent: *');
  writeFileSync(path.join(root, 'dist', 'site-b', 'index.html'), '<h1>B</h1>');
  writeFileSync(path.join(root, 'secret.txt'), 'outside dist');
  const port = 20000 + Math.floor(Math.random() * 20000);
  const args = ['--import', guard, path.join(root, 'src', 'preview.js'), '--port', String(port), ...(collect ? ['--collect'] : [])];
  const child = spawn(process.execPath, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let out = '';
  await new Promise(/** @type {(resolve: (v?: any) => void, reject: (e: Error) => void) => void} */ (resolve, reject) => {
    child.stdout.on('data', (d) => { out += d; if (/Preview:.*\n.*\n/.test(out)) resolve(); });
    child.stderr.on('data', (d) => reject(new Error(String(d))));
    child.on('exit', () => reject(new Error('preview exited early')));
    setTimeout(() => reject(new Error('preview did not start')), 5000);
  });
  return { port, root, out: () => out };
}

function req(port, method, p, body) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: body ? { 'content-type': 'application/json' } : {} }, (res) => {
      let data = '';
      res.on('data', (d) => (data += d));
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: data }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

const lead = (over = {}) => JSON.stringify({ name: 'Test Person', phone: '555-0100', need: 'a crane', town: 'Laredo', page: '/site-a/', ...over });

after(() => children.forEach((c) => c.kill()));

test('preview with --collect: says so, lists built sites, serves pages with the right types', async () => {
  const p = await startPreview({ collect: true });
  assert.match(p.out(), /Collecting form posts at \/__lead/);
  const home = await req(p.port, 'GET', '/');
  assert.equal(home.status, 200);
  assert.match(home.body, /href="\/site-a\/"/);
  assert.match(home.body, /href="\/site-b\/"/);
  const page = await req(p.port, 'GET', '/site-a/');
  assert.equal(page.status, 200);
  assert.match(page.type, /text\/html/);
  assert.equal(page.body, '<h1>A</h1>');
  assert.match((await req(p.port, 'GET', '/site-a/robots.txt')).type, /text\/plain/);
});

test('preview serves nothing outside dist/ (path traversal and encoded traversal get 404)', async () => {
  const p = await startPreview({ collect: false });
  for (const bad of ['/../secret.txt', '/%2e%2e/secret.txt', '/site-a/../../secret.txt', '/nope.html']) {
    const r = await req(p.port, 'GET', bad);
    assert.equal(r.status, 404, bad);
    assert.doesNotMatch(r.body, /outside dist/);
  }
});

test('preview without --collect: says collection is off, POST /__lead is refused and nothing is written', async () => {
  const p = await startPreview({ collect: false });
  assert.match(p.out(), /Form collection is off/);
  const r = await req(p.port, 'POST', '/__lead', lead());
  assert.equal(r.status, 405);
  assert.equal(existsSync(path.join(p.root, 'data', 'leads.local.json')), false);
});

test('preview with --collect: a valid post returns 204 and is saved to the temp data file only', async () => {
  const p = await startPreview({ collect: true });
  const r = await req(p.port, 'POST', '/__lead', lead({ extra: 'dropped' }));
  assert.equal(r.status, 204);
  const saved = JSON.parse(readFileSync(path.join(p.root, 'data', 'leads.local.json'), 'utf8'));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].extra, undefined);
});

test('preview with --collect: invalid json and missing fields get 400 and write nothing', async () => {
  const p = await startPreview({ collect: true });
  assert.equal((await req(p.port, 'POST', '/__lead', '{bad')).status, 400);
  assert.equal((await req(p.port, 'POST', '/__lead', JSON.stringify({ name: 'only' }))).status, 400);
  assert.equal(existsSync(path.join(p.root, 'data', 'leads.local.json')), false);
});

test('preview with --collect: leads for two sites are both kept, tagged by page, markup stays inert text', async () => {
  const p = await startPreview({ collect: true });
  await req(p.port, 'POST', '/__lead', lead({ name: 'Ann', page: '/site-a/' }));
  await req(p.port, 'POST', '/__lead', lead({ name: '<script>x()</script>', page: '/site-b/' }));
  const saved = JSON.parse(readFileSync(path.join(p.root, 'data', 'leads.local.json'), 'utf8'));
  assert.deepEqual(saved.map((l) => l.page), ['/site-a/', '/site-b/']);
  assert.equal(saved[1].name, '<script>x()</script>');
  // The preview never serves the data file back.
  assert.equal((await req(p.port, 'GET', '/data/leads.local.json')).status, 404);
});

test('preview with --collect: other methods and other paths are refused', async () => {
  const p = await startPreview({ collect: true });
  assert.equal((await req(p.port, 'PUT', '/__lead', lead())).status, 405);
  assert.equal((await req(p.port, 'POST', '/other', lead())).status, 405);
  assert.equal((await req(p.port, 'GET', '/__lead')).status, 404);
});

test('preview listens on 127.0.0.1 only', async () => {
  const src = readFileSync(path.join(here, '..', 'src', 'preview.js'), 'utf8');
  assert.match(src, /server\.listen\(port, '127\.0\.0\.1'/);
});
