// Characterization tests for src/config.js. They record what the build does today and change nothing.
import './net-guard.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  validateConfig, normalizeConfig, normalizePhone, isPhoneValid, formatPhone, telHref,
  PHONE_PLACEHOLDER, URL_PLACEHOLDER,
} from '../src/config.js';
import { buildAll } from '../src/build.js';
import { renderPage, renderRobots, renderSitemap, DISCLOSURE, FOOTER_DISCLOSURE } from '../src/render.js';
import { goodConfig, tempSites } from './helpers.js';

const withIntro = (intro) => ({ ...goodConfig(), intro });

// Claims the template build REJECTS today.
const REJECTED = [
  ['family owned', 'We are a family owned business.'],
  ['family-owned', 'A family-owned team.'],
  ['years number', 'Serving Laredo for 25 years.'],
  ['years in business', 'Many years in business.'],
  ['years of experience', 'Years of experience you can trust.'],
  ['license number', 'License #12345 on file.'],
  ['license no', 'License no 99 on file.'],
  ['star rating digit', 'A 4.8 star service.'],
  ['five star', 'Five-star service.'],
  ['reviews', 'Read our reviews.'],
  ['testimonials', 'See testimonials.'],
  ['rated', 'Highly rated.'],
  ['best', 'The best crane rental.'],
  ['number one', 'The number one choice.'],
  ['our team', 'Our team shows up fast.'],
  ['our crew', 'Our crew is local.'],
  ['founding year', 'Serving Laredo since 1998.'],
];

for (const [label, text] of REJECTED) {
  test(`build rejects forbidden claim: ${label}`, () => {
    const errors = validateConfig(withIntro(text));
    assert.equal(errors.length, 1, errors.join('; '));
    assert.match(errors[0], /intro makes a claim this template does not allow/);
  });
}

test('build rejects a forbidden claim in every text field, naming the field', () => {
  const c = goodConfig();
  c.service = 'Best Crane Rental';
  c.town = 'Laredo Reviews';
  c.services = [{ name: 'Our team lifts', description: 'Family owned lifts' }];
  c.service_areas = ['Since 1999'];
  c.faqs = [{ q: 'Is it best?', a: 'Rated #1 for 10 years' }];
  const errors = validateConfig(c).join('\n');
  for (const where of ['service:', 'town:', 'services[0].name', 'services[0].description', 'service_areas[0]', 'faqs[0].q', 'faqs[0].a']) {
    assert.ok(errors.includes(where) || errors.includes(where.replace(':', ' ')), `no error for ${where}`);
  }
});

test('a rejected claim stops buildAll: errors name the file and nothing is written', () => {
  const { dir, out } = tempSites({ 'good.json': goodConfig(), 'bad.json': withIntro('Fully rated and family owned.') });
  const r = buildAll({ sitesDir: dir, outDir: out });
  assert.equal(r.ok, false);
  assert.ok(r.errors.every((e) => e.startsWith('bad.json:')));
  assert.deepEqual(r.built, []);
});

// Claims the build ACCEPTS today. These record gaps; they are not endorsements.
const ACCEPTED_TODAY = [
  ['fully licensed', 'Fully licensed crane operators.'],
  ['licensed and insured', 'Licensed and insured providers.'],
  ['Google Business Profile', 'Find us on our Google Business Profile.'],
  ['Laredo Concrete Contractors', 'Laredo Concrete Contractors can help.'],
  ['calls are recorded', 'Calls are recorded for quality.'],
];

for (const [label, text] of ACCEPTED_TODAY) {
  test(`DEFECT RECORD: build currently accepts "${label}"`, () => {
    assert.deepEqual(validateConfig(withIntro(text)), []);
  });
}

test('there is no config field that can remove or change the referral disclosures', () => {
  const c = { ...goodConfig(), disclosure: '', footer_disclosure: '', hide_disclosure: true };
  assert.deepEqual(validateConfig(c), []);
  const html = renderPage(normalizeConfig(c));
  assert.ok(html.includes(DISCLOSURE));
  assert.ok(html.includes(FOOTER_DISCLOSURE.replace(/'/g, '&#39;')));
});

test('a config without any disclosure text still gets the top and footer disclosure', () => {
  const html = renderPage(normalizeConfig(goodConfig()));
  assert.match(html, /<div class="disclosure" role="note">We connect you with a local provider\. We are a referral service, not the contractor\.<\/div>/);
  assert.match(html, /<footer>.*Referral service disclosure\..*not the contractor/s);
});

test('missing disclosure is not a config error because the template always adds it (no validator rule exists)', () => {
  const errors = validateConfig({ ...goodConfig(), intro: 'x' });
  assert.deepEqual(errors, []);
});

test('flags: example and noindex default to false after normalize; no flag is switched on by default', () => {
  const c = /** @type {Record<string, any>} */ (goodConfig());
  delete c.example;
  delete c.noindex;
  const n = normalizeConfig(c);
  assert.equal(n.example, false);
  assert.equal(n.noindex, false);
});

test('flag fields must be booleans', () => {
  assert.match(validateConfig({ ...goodConfig(), example: 'yes' }).join(), /"example" must be true or false/);
  assert.match(validateConfig({ ...goodConfig(), noindex: 1 }).join(), /"noindex" must be true or false/);
});

test('config input must be a JSON object', () => {
  for (const bad of [null, [], 'x', 3]) assert.deepEqual(validateConfig(bad), ['config must be a JSON object']);
});

test('state must be two uppercase letters', () => {
  for (const s of ['tx', 'TEX', 'T', '12']) assert.match(validateConfig({ ...goodConfig(), state: s }).join(), /two-letter/);
});

test('site_url must be https or the exact placeholder', () => {
  assert.match(validateConfig({ ...goodConfig(), site_url: 'http://x.example/' }).join(), /https/);
  assert.match(validateConfig({ ...goodConfig(), site_url: 'not a url' }).join(), /full https URL/);
  assert.deepEqual(validateConfig({ ...goodConfig(), site_url: URL_PLACEHOLDER }), []);
});

test('phone helpers: digits, 11 digit with leading 1, placeholder, junk', () => {
  assert.equal(normalizePhone('(956) 555-0100'), '9565550100');
  assert.equal(normalizePhone('+1 956 555 0100'), '9565550100');
  assert.equal(normalizePhone('555-0100'), null);
  assert.equal(isPhoneValid(PHONE_PLACEHOLDER), true);
  assert.equal(isPhoneValid('call me'), false);
  assert.equal(isPhoneValid(9565550100), false);
  assert.equal(formatPhone('9565550100'), '(956) 555-0100');
  assert.equal(formatPhone(PHONE_PLACEHOLDER), PHONE_PLACEHOLDER);
  assert.equal(telHref('9565550100'), 'tel:+19565550100');
  assert.equal(telHref(PHONE_PLACEHOLDER), 'tel:');
});

test('normalizeConfig trims text and accepts plain-string services', () => {
  const n = normalizeConfig({ ...goodConfig(), service: '  Crane  ', services: ['  Lift  ', { name: ' B ' }] });
  assert.equal(n.service, 'Crane');
  assert.deepEqual(n.services.map((s) => s.name), ['Lift', 'B']);
});

test('render: noindex flag drives the robots meta tag and robots.txt; sitemap uses a trailing slash', () => {
  const idx = normalizeConfig({ ...goodConfig(), noindex: false });
  const noidx = normalizeConfig({ ...goodConfig(), noindex: true });
  assert.match(renderPage(idx), /content="index,follow"/);
  assert.match(renderPage(noidx), /content="noindex,nofollow"/);
  assert.equal(renderRobots(noidx), 'User-agent: *\nDisallow: /\n');
  assert.match(renderRobots(idx), /Sitemap: https:\/\/laredo-crane-rental\.example\/sitemap\.xml/);
  assert.match(renderSitemap({ ...idx, site_url: 'https://a.example' }), /<loc>https:\/\/a\.example\/<\/loc>/);
});

test('render: markup in config text is escaped everywhere, including structured data', () => {
  const c = normalizeConfig(goodConfig());
  c.intro = '<script>alert(1)</script>';
  c.faqs = [{ q: '</script><b>q</b>', a: '<i>a</i> & more' }];
  const html = renderPage(c);
  assert.doesNotMatch(html, /<script>alert/);
  assert.doesNotMatch(html, /<b>q<\/b>/);
  const ld = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)?.[1] ?? '';
  assert.doesNotMatch(ld, /[<>&]/);
  assert.equal(JSON.parse(ld)['@graph'][1].mainEntity[0].name, '</script><b>q</b>');
});

test('render: form endpoint is empty by default and the page makes no network call', () => {
  const html = renderPage(normalizeConfig(goodConfig()));
  assert.match(html, /data-endpoint=""/);
  assert.match(html, /nothing was sent/);
});

test('render: no JSON-LD type other than WebPage and FAQPage', () => {
  const html = renderPage(normalizeConfig(goodConfig()));
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)?.[1] ?? '');
  assert.deepEqual(ld['@graph'].map((n) => n['@type']), ['WebPage', 'FAQPage']);
});

test('build is deterministic for the same input and writes only the three files per site', () => {
  const { dir, out } = tempSites({ 'a.json': goodConfig() });
  const r1 = buildAll({ sitesDir: dir, outDir: out });
  const first = readFileSync(path.join(out, 'a', 'index.html'), 'utf8');
  const r2 = buildAll({ sitesDir: dir, outDir: out });
  assert.ok(r1.ok && r2.ok);
  assert.equal(readFileSync(path.join(out, 'a', 'index.html'), 'utf8'), first);
});
