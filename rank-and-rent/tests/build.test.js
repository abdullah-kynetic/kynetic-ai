import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { buildAll, formEndpointFromEnv } from '../src/build.js';
import { goodConfig, tempSites } from './helpers.js';

test('a bad config fails the whole build and writes nothing', () => {
  const bad = goodConfig();
  delete (/** @type {Record<string, unknown>} */ (bad)).town;
  const { dir, out } = tempSites({ 'good-one.json': goodConfig(), 'bad-one.json': bad });
  const r = buildAll({ sitesDir: dir, outDir: out });
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /^bad-one\.json: missing required field "town"/);
  assert.equal(existsSync(path.join(out, 'good-one')), false);
});

test('invalid JSON, bad file names and empty folders give clear errors', () => {
  const a = tempSites({ 'broken.json': '{ nope' });
  assert.match(buildAll({ sitesDir: a.dir, outDir: a.out }).errors[0], /broken\.json: not valid JSON/);
  const b = tempSites({ 'Bad Name.json': goodConfig() });
  assert.match(buildAll({ sitesDir: b.dir, outDir: b.out }).errors[0], /file name must be lowercase/);
  const c = tempSites({});
  assert.match(buildAll({ sitesDir: c.dir, outDir: c.out }).errors[0], /no \.json site configs/);
  assert.match(buildAll({ sitesDir: '/nonexistent-dir-xyz', outDir: c.out }).errors[0], /cannot read sites folder/);
});

test('a live (non-example, indexable) site cannot keep placeholders', () => {
  const cfg = { ...goodConfig(), example: false, noindex: false, phone: '[TRACKING NUMBER]' };
  const { dir, out } = tempSites({ 'live.json': cfg });
  const r = buildAll({ sitesDir: dir, outDir: out });
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /cannot have a placeholder/);
});

test('placeholder phone builds with a warning', () => {
  const { dir, out } = tempSites({ 'p.json': { ...goodConfig(), phone: '[TRACKING NUMBER]' } });
  const r = buildAll({ sitesDir: dir, outDir: out });
  assert.ok(r.ok);
  assert.match(r.warnings[0], /phone is still \[TRACKING NUMBER\]/);
});

test('form endpoint env: off unless RR_FORM_ENABLED is exactly 1', () => {
  assert.equal(formEndpointFromEnv({}), '');
  assert.equal(formEndpointFromEnv({ RR_FORM_ENDPOINT: 'https://hooks.example/x' }), '');
  assert.equal(formEndpointFromEnv({ RR_FORM_ENABLED: 'true', RR_FORM_ENDPOINT: 'https://hooks.example/x' }), '');
  assert.equal(formEndpointFromEnv({ RR_FORM_ENABLED: '1' }), '');
  assert.equal(formEndpointFromEnv({ RR_FORM_ENABLED: '1', RR_FORM_ENDPOINT: 'https://hooks.example/x' }), 'https://hooks.example/x');
  assert.equal(formEndpointFromEnv({ RR_FORM_ENABLED: '1', RR_FORM_ENDPOINT: '/__lead' }), '/__lead');
  assert.throws(() => formEndpointFromEnv({ RR_FORM_ENABLED: '1', RR_FORM_ENDPOINT: 'http://evil.example/x' }));
});

test('default build has no endpoint in the form and posts nothing', () => {
  const { dir, out } = tempSites({ 'a.json': goodConfig() });
  assert.ok(buildAll({ sitesDir: dir, outDir: out, env: { RR_FORM_ENDPOINT: 'https://hooks.example/x' } }).ok);
  const html = readFileSync(path.join(out, 'a', 'index.html'), 'utf8');
  assert.match(html, /data-endpoint=""/);
  assert.ok(!html.includes('hooks.example'));
  assert.match(html, /nothing was sent/);
});

test('with the env switch on, the endpoint is written into the form', () => {
  const { dir, out } = tempSites({ 'a.json': goodConfig() });
  assert.ok(buildAll({ sitesDir: dir, outDir: out, env: { RR_FORM_ENABLED: '1', RR_FORM_ENDPOINT: 'https://hooks.example/x' } }).ok);
  assert.match(readFileSync(path.join(out, 'a', 'index.html'), 'utf8'), /data-endpoint="https:\/\/hooks\.example\/x"/);
});
