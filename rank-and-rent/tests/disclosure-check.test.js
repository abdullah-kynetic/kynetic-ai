import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { checkConfig, checkHtml } from '../scripts/disclosure-check.js';
import { renderPage, DISCLOSURE } from '../src/render.js';
import { normalizeConfig } from '../src/config.js';
import { root, goodConfig, loadExample, tempSites } from './helpers.js';

const rules = (/** @type {{findings: {rule: string}[]}} */ r) => r.findings.map((f) => f.rule);
const withText = (/** @type {Record<string, any>} */ patch) => ({ ...goodConfig(), ...patch });

test('clean synthetic config passes, and so do both existing site configs', () => {
  assert.deepEqual(checkConfig(goodConfig()).findings, []);
  for (const n of ['laredo-crane-rental', 'tyler-septic-service']) assert.deepEqual(checkConfig(loadExample(n)).findings, [], n);
});

test('page with the exact referral sentence passes', () => {
  const html = renderPage(normalizeConfig(goodConfig()));
  assert.ok(html.includes(DISCLOSURE));
  assert.deepEqual(checkHtml(html), []);
});

test('missing referral disclosure is flagged (top and footer)', () => {
  const html = renderPage(normalizeConfig(goodConfig()));
  const top = checkHtml(html.split(DISCLOSURE).join('Call us now.'));
  assert.deepEqual(top.map((f) => f.rule), ['missing-referral-disclosure']);
  assert.match(top[0].reason, /Top-of-page/);
  const bare = checkHtml('<html><body><h1>Crane Rental</h1></body></html>');
  assert.equal(bare.filter((f) => f.rule === 'missing-referral-disclosure').length, 2);
});

test('"Laredo Concrete Contractors, fully licensed" fails with both reasons', () => {
  const r = checkConfig(withText({ service: 'Concrete', intro: 'Laredo Concrete Contractors, fully licensed.' }));
  assert.deepEqual(rules(r).sort(), ['forbidden-name', 'licensed-claim']);
});

test('fake reviews and ratings are flagged', () => {
  for (const text of ['Read our reviews.', 'Rated 5 stars by customers.', 'What our customers say', 'Top-rated in town', '4.9/5 average']) {
    assert.ok(rules(checkConfig(withText({ intro: text }))).includes('fake-reviews'), text);
  }
});

test('fake Google Business Profile claims are flagged', () => {
  for (const text of ['Find us on Google Business Profile.', 'See our Google reviews', 'Verified on Google Maps']) {
    assert.ok(rules(checkConfig(withText({ intro: text }))).includes('fake-gbp'), text);
  }
  const html = renderPage(normalizeConfig(goodConfig())).replace('</main>', '<iframe src="https://www.google.com/maps/embed?x=1"></iframe></main>');
  assert.ok(checkHtml(html).some((f) => f.rule === 'fake-gbp'));
});

test('licensed claims are flagged', () => {
  for (const text of ['Fully licensed and insured.', 'Licensed provider', 'Our license is current']) {
    assert.ok(rules(checkConfig(withText({ intro: text }))).includes('licensed-claim'), text);
  }
});

test('the forbidden name is flagged in any case', () => {
  assert.ok(rules(checkConfig(withText({ town: 'LAREDO CONCRETE CONTRACTORS' }))).includes('forbidden-name'));
});

test('recording: mention without a notice fails; with a notice before the call button passes', () => {
  const r = checkConfig(withText({ intro: 'Calls are recorded for quality.' }));
  assert.ok(rules(r).includes('recording-notice-missing'));

  const base = renderPage(normalizeConfig(withText({ intro: 'Calls are recorded for quality.' })));
  const notice = '<p id="recording-notice">This call may be recorded.</p>';
  const before = base.replace('<header class="hero">', `${notice}<header class="hero">`);
  assert.deepEqual(checkHtml(before).filter((f) => f.rule.startsWith('recording')), []);
  const after = base.replace('</main>', `${notice}</main>`);
  assert.deepEqual(checkHtml(after).map((f) => f.rule), ['recording-notice-after-call-button']);
  const empty = base.replace('<header class="hero">', '<p id="recording-notice">Welcome.</p><header class="hero">');
  assert.ok(checkHtml(empty).some((f) => f.rule === 'recording-notice-missing'));
});

test('page that never mentions recording needs no recording notice', () => {
  assert.ok(!rules(checkConfig(goodConfig())).some((r) => r.startsWith('recording')));
});

test('CLI: clean config exits 0, each failing config exits nonzero', () => {
  const cases = {
    'clean.json': goodConfig(),
    'licensed.json': withText({ intro: 'Fully licensed.' }),
    'name.json': withText({ town: 'Laredo Concrete Contractors' }),
    'reviews.json': withText({ intro: 'Five star reviews.' }),
    'gbp.json': withText({ intro: 'See our Google Business Profile.' }),
    'record.json': withText({ intro: 'All calls are recorded.' }),
    'both.json': withText({ intro: 'Laredo Concrete Contractors, fully licensed' }),
  };
  const { dir } = tempSites(cases);
  const run = (/** @type {string} */ f) =>
    spawnSync(process.execPath, [path.join(root, 'scripts', 'disclosure-check.js'), '--config', path.join(dir, f)], { encoding: 'utf8' });
  assert.equal(run('clean.json').status, 0);
  for (const f of Object.keys(cases).filter((n) => n !== 'clean.json')) assert.equal(run(f).status, 1, f);
  const both = run('both.json').stdout;
  assert.match(both, /\[licensed-claim\]/);
  assert.match(both, /\[forbidden-name\]/);
});

test('CLI: html mode fails a page with no disclosure and exit 2 on a missing file', () => {
  const { dir } = tempSites({});
  const f = path.join(dir, 'p.html');
  writeFileSync(f, '<html><body>Hi</body></html>');
  const script = path.join(root, 'scripts', 'disclosure-check.js');
  assert.equal(spawnSync(process.execPath, [script, '--html', f]).status, 1);
  assert.equal(spawnSync(process.execPath, [script, '--html', path.join(dir, 'nope.html')]).status, 2);
});

test('CLI default run checks the existing site configs and passes', () => {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'disclosure-check.js')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /laredo-crane-rental/);
  assert.match(r.stdout, /tyler-septic-service/);
});
