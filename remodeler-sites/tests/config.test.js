import test from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig, normalizeConfig } from '../src/config.js';
import { sample, SAMPLE_BY_TEMPLATE } from './helpers.js';

const base = () => sample(SAMPLE_BY_TEMPLATE.luxury);

test('every sample validates with no errors or warnings', () => {
  for (const [t, name] of Object.entries(SAMPLE_BY_TEMPLATE)) {
    const v = validateConfig(sample(name), name);
    assert.deepEqual(v.errors, [], `${t} errors`);
    assert.deepEqual(v.warnings, [], `${t} warnings`);
  }
});

test('missing required fields fail with a clear message naming the field', () => {
  const c = base();
  delete c.business.name;
  delete c.contact.phone;
  delete c.hero.headline;
  c.services = [];
  const { errors } = validateConfig(c, 'x.json');
  const text = errors.join('\n');
  for (const field of ['business.name', 'contact.phone.display', 'hero.headline', 'services']) assert.match(text, new RegExp(field.replace('.', '\\.')));
  assert.match(text, /^x\.json:/m);
});

test('unknown template name fails and lists the valid ones', () => {
  const c = base();
  c.template = 'fancy';
  const { errors } = validateConfig(c, 'x.json');
  assert.equal(errors.length, 1);
  assert.match(errors[0], /"fancy" is not a known template/);
  assert.match(errors[0], /luxury, bold, warm, minimal, leadgen/);
});

test('bad hex colour fails', () => {
  const c = base();
  c.colors = { primary: 'red', accent: '#12345' };
  const { errors } = validateConfig(c);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /colors\.primary/);
});

test('bad booking url, phone, state and site url fail', () => {
  const c = base();
  c.cta.booking_url = 'http://insecure.example';
  c.contact.phone.display = '12';
  c.state = 'Texas';
  c.seo.site_url = 'example.com';
  const text = validateConfig(c).errors.join('\n');
  for (const f of ['cta.booking_url', 'contact.phone.display', 'state', 'seo.site_url']) assert.ok(text.includes(f), f);
});

test('low contrast text colour produces a warning', () => {
  const c = base();
  c.colors = { text: '#cccccc', background: '#ffffff' };
  const v = validateConfig(c);
  assert.equal(v.errors.length, 0);
  assert.match(v.warnings.join(), /contrast/);
});

test('normalize: samples default to noindex, real clients to index; tel derived; optional lists default empty', () => {
  const sampleCfg = normalizeConfig(base());
  assert.equal(sampleCfg.seo.noindex, true);
  assert.equal(sampleCfg.contact.phone.tel, '+12145550142');
  const real = base();
  real.flags = { is_sample: false };
  delete real.reviews;
  delete real.rating_summary;
  const n = normalizeConfig(real);
  assert.equal(n.seo.noindex, false);
  assert.deepEqual(n.reviews, []);
  assert.equal(n.rating_summary, null);
  assert.equal(n.derived.ctaHref, '#quote');
});

test('normalize: booking_url becomes the CTA target', () => {
  const c = base();
  c.cta.booking_url = 'https://cal.com/someone/visit';
  assert.equal(normalizeConfig(c).derived.ctaHref, 'https://cal.com/someone/visit');
});

test('rating_summary must be real numbers', () => {
  const c = base();
  c.rating_summary = { rating: 9, count: 0 };
  assert.match(validateConfig(c).errors.join(), /rating_summary/);
});
