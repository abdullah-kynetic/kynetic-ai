import test from 'node:test';
import assert from 'node:assert/strict';
import { fromDemoCustomValues } from '../src/adapters/from-demo-custom-values.js';
import { validateConfig } from '../src/config.js';
import { TEMPLATES, buildClients, page, jsonLd } from './helpers.js';

/** @returns {any} */
const cv = () => ({
  slug: 'acme-remodeling',
  business: {
    name: 'Acme Remodeling', owner_first_name: 'Sam', logo_url: 'https://acme.example/logo.png', logo_data_uri: null, logo_fallback_text: 'Acme Remodeling',
    colors: { primary: '#224466', accent: '#cc5500', background: '#ffffff', text: '#1a1a1a', dark: '#101820' },
    phone_display: '(214) 555-0100', website: 'https://acme.example', city: 'Plano', metro: 'Dallas-Fort Worth, TX',
    specialties: ['Kitchens', 'Bathrooms'], rating: 4.7, review_count: 52, project_photos: [],
  },
  cta_url: 'https://www.kyneticai.com', meta: { is_sample: true, placeholder: false },
});

test('adapter output validates and builds for every template', async () => {
  for (const t of TEMPLATES) {
    const { config, notes } = fromDemoCustomValues(cv(), { template: t });
    assert.equal(config.template, t);
    const v = validateConfig(config, t);
    assert.deepEqual(v.errors, []);
    assert.ok(notes.length > 0);
  }
  const clients = Object.fromEntries(TEMPLATES.map((t) => [`acme-${t}`, fromDemoCustomValues(cv(), { template: t }).config]));
  const { result, outDir } = await buildClients(clients);
  assert.deepEqual(result.errors, []);
  assert.match(page(outDir, 'acme-bold'), /Acme Remodeling/);
});

test('adapter maps fields and never invents reviews', () => {
  const { config } = fromDemoCustomValues(cv(), { template: 'warm' });
  assert.equal(config.business.name, 'Acme Remodeling');
  assert.equal(config.business.owner_name, 'Sam');
  assert.equal(config.colors.primary, '#224466');
  assert.equal(config.contact.phone.display, '(214) 555-0100');
  assert.equal(config.city, 'Plano');
  assert.equal(config.state, 'TX');
  assert.deepEqual(config.services.map((/** @type {any} */ s) => s.name), ['Kitchens', 'Bathrooms']);
  assert.deepEqual(config.rating_summary, { rating: 4.7, count: 52 });
  assert.equal(config.reviews, undefined);
  assert.equal(config.cta.booking_url, 'https://www.kyneticai.com');
  assert.equal(config.flags.is_sample, true);
  assert.equal(config.seo.noindex, true);
});

test('adapter fills gaps with neutral defaults and skips remote images', () => {
  const c = cv();
  c.business.specialties = [];
  c.business.rating = null;
  c.business.review_count = null;
  c.business.project_photos = ['https://cdn.example/a.jpg', 'photos/b.jpg'];
  c.meta.is_sample = false;
  const { config, notes } = fromDemoCustomValues(c, { template: 'leadgen' });
  assert.deepEqual(config.services, [{ name: 'Home remodeling' }]);
  assert.equal(config.rating_summary, undefined);
  assert.equal(config.hero.image, 'photos/b.jpg');
  assert.equal(config.projects.length, 1);
  assert.match(notes.join('\n'), /remote or absolute/);
  assert.equal(config.flags.is_sample, false);
});

test('adapter refuses to guess a phone number or a state', () => {
  const noPhone = cv();
  noPhone.business.phone_display = '';
  assert.throws(() => fromDemoCustomValues(noPhone, { template: 'bold' }), /phone/);
  const noState = cv();
  noState.business.metro = 'Dallas';
  assert.throws(() => fromDemoCustomValues(noState, { template: 'bold' }), /state/);
  assert.equal(fromDemoCustomValues(noState, { template: 'bold', state: 'TX' }).config.state, 'TX');
  assert.throws(() => fromDemoCustomValues(cv(), { template: 'nope' }), /template/);
});

test('adapter: svg data address becomes the inline logo, rendered with no address or rating invented', async () => {
  const c = cv();
  c.business.logo_data_uri = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>').toString('base64')}`;
  c.business.rating = null;
  const { config } = fromDemoCustomValues(c, { template: 'minimal' });
  assert.ok(config.business.logo.startsWith('<svg'));
  const { result, outDir } = await buildClients({ acme: config });
  assert.deepEqual(result.errors, []);
  const html = page(outDir, 'acme');
  assert.match(html, /brand-svg/);
  const ld = jsonLd(html);
  assert.equal(ld.aggregateRating, undefined);
  assert.equal(ld.address, undefined);
});
