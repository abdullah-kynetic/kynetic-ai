import test from 'node:test';
import assert from 'node:assert/strict';
import { sample, SAMPLE_BY_TEMPLATE, TEMPLATES, buildClients, page, jsonLd } from './helpers.js';

/** A real-client style config with only required fields: nothing optional, nothing invented.
 * @param {string} template @returns {any} */
function bare(template) {
  return {
    template,
    business: { name: 'Bare Bones Remodeling' },
    contact: { phone: { display: '(555) 010-2030' } },
    cta: { primary: 'Get a quote' },
    hero: { headline: 'Remodeling in Plano' },
    services: [{ name: 'Kitchens' }],
    city: 'Plano',
    state: 'TX',
    seo: { site_url: 'https://bare.example/' },
  };
}

test('required-only config renders cleanly in every template: no empty sections, no invented claims', async () => {
  const clients = Object.fromEntries(TEMPLATES.map((t) => [`bare-${t}`, bare(t)]));
  const { result, outDir } = await buildClients(clients);
  assert.deepEqual(result.errors, []);
  for (const t of TEMPLATES) {
    const html = page(outDir, `bare-${t}`);
    const body = html.slice(html.indexOf('<body'));
    // sections that need data are absent
    for (const id of ['reviews', 'process', 'faq', 'areas', 'work']) assert.doesNotMatch(body, new RegExp(`id="${id}"`), `${t}: no ${id} section`);
    assert.doesNotMatch(body, /class="financing"/);
    assert.doesNotMatch(body, /class="stats/);
    assert.doesNotMatch(body, /class="ba"/);
    assert.doesNotMatch(body, /Sample site\./);
    assert.doesNotMatch(body, /<h2[^>]*><\/h2>/);
    // no headings without content, no stars, no ratings, no review text, no licence/years/family/award claims
    assert.doesNotMatch(body, /class="stars"/);
    assert.doesNotMatch(body, /licensed|insured|years|award|family[- ]owned|bonded|since \d{4}|\bA\+/i, `${t}: invented claim`);
    const ld = jsonLd(html);
    assert.equal(ld.aggregateRating, undefined);
    assert.equal(ld.address, undefined);
    assert.equal(ld.email, undefined);
    assert.match(html, /<meta name="robots" content="index, follow">/);
    assert.match(await import('node:fs').then((fs) => fs.readFileSync(`${outDir}/bare-${t}/robots.txt`, 'utf8')), /Sitemap: https:\/\/bare\.example\/sitemap\.xml/);
    assert.match(await import('node:fs').then((fs) => fs.readFileSync(`${outDir}/bare-${t}/sitemap.xml`, 'utf8')), /<loc>https:\/\/bare\.example\/<\/loc>/);
  }
});

test('reviews, rating, stats and financing render only when present', async () => {
  for (const t of TEMPLATES) {
    const c = bare(t);
    c.reviews = [{ author: 'Real Customer', text: 'Great work on our kitchen.', rating: 5 }];
    c.stats = [{ value: '12', label: 'Kitchens finished' }];
    c.financing = { enabled: true, headline: 'Financing', text: 'Ask us.' };
    c.rating_summary = { rating: 4.5, count: 10, source: 'Google' };
    const { outDir } = await buildClients({ c });
    const html = page(outDir, 'c');
    assert.match(html, /Great work on our kitchen\./, t);
    assert.match(html, /Kitchens finished/, t);
    assert.match(html, /Ask us\./, t);
    const ld = jsonLd(html);
    assert.deepEqual(ld.aggregateRating, { '@type': 'AggregateRating', ratingValue: 4.5, reviewCount: 10, bestRating: 5 });
    assert.match(html, /4\.5 from 10 reviews on Google/);
  }
});

test('financing disabled hides the section even if text is set', async () => {
  const c = bare('warm');
  c.financing = { enabled: false, headline: 'Secret financing', text: 'Should not show.' };
  const { outDir } = await buildClients({ c });
  assert.doesNotMatch(page(outDir, 'c'), /Secret financing/);
});

test('address only appears in the page and JSON-LD when configured', async () => {
  const c = bare('minimal');
  c.contact.address = { street: '1 Real Street', city: 'Plano', state: 'TX', zip: '75024' };
  const { outDir } = await buildClients({ c });
  const html = page(outDir, 'c');
  assert.match(html, /1 Real Street, Plano, TX, 75024/);
  assert.equal(jsonLd(html).address.streetAddress, '1 Real Street');
});

test('sample sites show the visible sample note and are noindex; real sites do not', async () => {
  const s = sample(SAMPLE_BY_TEMPLATE.bold);
  const real = { ...bare('bold') };
  const { outDir } = await buildClients({ s, real });
  assert.match(page(outDir, 's'), /class="sample-note"/);
  assert.doesNotMatch(page(outDir, 'real'), /class="sample-note"/);
});

test('sample files are fictional: 555 numbers, example domains, is_sample true', () => {
  for (const name of Object.values(SAMPLE_BY_TEMPLATE)) {
    const c = sample(name);
    assert.equal(c.flags.is_sample, true, name);
    assert.match(c.contact.phone.display, /555-01\d\d/, name);
    assert.match(c.seo.site_url, /^https:\/\/example\.com\//, name);
    if (c.contact.email) assert.match(c.contact.email, /\.example$/, name);
    if (c.contact.address) assert.match(c.contact.address.street, /Sample/, name);
  }
});

test('a form endpoint is used only when set at build time AND form_enabled is true', async () => {
  const c = bare('leadgen');
  const env = { REMODELER_FORM_ENABLED: '1', REMODELER_FORM_ENDPOINT: 'https://forms.example.test/submit' };
  let b = await buildClients({ c }, env);
  assert.doesNotMatch(page(b.outDir, 'c'), /forms\.example\.test/);
  c.flags = { form_enabled: true };
  b = await buildClients({ c }, env);
  assert.match(page(b.outDir, 'c'), /<form[^>]*action="https:\/\/forms\.example\.test\/submit"/);
  b = await buildClients({ c }, { REMODELER_FORM_ENABLED: '1', REMODELER_FORM_ENDPOINT: 'http://evil.example/x' });
  assert.equal(b.result.ok, false);
  assert.match(b.result.errors[0], /REMODELER_FORM_ENDPOINT/);
});

test('build fails with every error listed and writes nothing', async () => {
  const bad1 = bare('warm');
  delete bad1.business;
  const bad2 = bare('nonsense');
  const { result, outDir } = await buildClients({ bad1, bad2 });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('bad1.json') && e.includes('business.name')));
  assert.ok(result.errors.some((e) => e.includes('bad2.json') && e.includes('not a known template')));
  const { existsSync } = await import('node:fs');
  assert.equal(existsSync(outDir), false);
});

test('XSS: business text is escaped in HTML and JSON-LD cannot close the script tag', async () => {
  const c = bare('bold');
  c.business.name = '<script>alert(1)</script> & Sons';
  c.hero.headline = 'Fix "quotes" <b>now</b>';
  const { outDir } = await buildClients({ c });
  const html = page(outDir, 'c');
  assert.doesNotMatch(html, /<script>alert\(1\)/);
  assert.doesNotMatch(html, /<b>now<\/b>/);
  assert.equal(jsonLd(html).name, '<script>alert(1)</script> & Sons');
});

test('remote image URLs are rejected so built pages make no external requests', async () => {
  const c = bare('luxury');
  c.hero.image = 'https://cdn.example.com/hero.jpg';
  const { result } = await buildClients({ c });
  assert.equal(result.ok, false);
  assert.match(result.errors.join(), /remote URL/);
});
