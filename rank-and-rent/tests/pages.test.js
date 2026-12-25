import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { buildAll } from '../src/build.js';
import { DISCLOSURE } from '../src/render.js';
import { root, tempSites, loadExample } from './helpers.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

/** @type {string} */
let out;
before(() => {
  out = mkdtempSync(path.join(tmpdir(), 'rr-out-'));
  const r = buildAll({ sitesDir: path.join(root, 'sites'), outDir: out });
  assert.ok(r.ok, r.errors.join('\n'));
});

const read = (/** @type {string} */ slug, /** @type {string} */ file) => readFileSync(path.join(out, slug, file), 'utf8');

test('both example configs build into their own folders', () => {
  for (const slug of ['laredo-crane-rental', 'tyler-septic-service']) {
    for (const f of ['index.html', 'sitemap.xml', 'robots.txt']) assert.ok(existsSync(path.join(out, slug, f)), `${slug}/${f}`);
  }
});

const cases = [
  ['laredo-crane-rental', 'Crane Rental', 'Laredo', '+19565550100'],
  ['tyler-septic-service', 'Septic Service', 'Tyler', ''],
];

for (const [slug, service, town, tel] of cases) {
  test(`${slug}: title, description, one H1, call link, disclosure`, () => {
    const html = read(slug, 'index.html');
    assert.match(html, new RegExp(`<title>${service} in ${town}, TX \\|`));
    assert.match(html, new RegExp(`<meta name="description" content="[^"]*${service.toLowerCase()} in ${town}, TX`));
    assert.equal((html.match(/<h1[ >]/g) || []).length, 1);
    assert.match(html, new RegExp(`<h1>${service} in ${town}, TX</h1>`));
    assert.match(html, /<a class="call" id="call-top" href="tel:/);
    assert.match(html, /id="call-sticky" href="tel:/);
    if (tel) assert.ok(html.includes(`href="tel:${tel}"`));
    assert.equal(DISCLOSURE, 'We connect you with a local provider. We are a referral service, not the contractor.');
    assert.doesNotMatch(html, /licensed/i, 'the word licensed is not used in disclosure wording');
    assert.ok(html.includes(DISCLOSURE), 'top disclosure');
    const top = html.indexOf(DISCLOSURE);
    assert.ok(top < html.indexOf('<h1>'), 'disclosure appears before the headline');
    assert.match(html.split('<footer>')[1], /referral service/i, 'footer disclosure');
    assert.match(html, /Example site\./);
    assert.match(html, /<meta name="robots" content="noindex,nofollow">/);
  });

  test(`${slug}: form has the four fields and a service area list`, () => {
    const html = read(slug, 'index.html');
    for (const name of ['name', 'phone', 'need', 'town']) assert.match(html, new RegExp(`name="${name}"`));
    assert.match(html, /<ul class="areas">/);
    assert.match(html, /<details>/);
  });

  test(`${slug}: no LocalBusiness schema, no invented reviews, ratings or third-party scripts`, () => {
    const html = read(slug, 'index.html');
    assert.doesNotMatch(html, /LocalBusiness|aggregateRating|AggregateRating|"Review"|itemprop|PostalAddress|"Organization"|HomeAndConstructionBusiness/);
    assert.doesNotMatch(html, /\bstars?\b|testimonial|family[- ]owned|years in business|license #/i);
    assert.doesNotMatch(html, /<script[^>]+src=/i, 'no external scripts');
    assert.doesNotMatch(html, /<link[^>]+rel="stylesheet"/i, 'css is inlined');
    assert.doesNotMatch(html, /<img\b/i, 'no images');
    const ld = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s);
    assert.ok(ld);
    const graph = JSON.parse(ld[1])['@graph'];
    assert.deepEqual(graph.map((/** @type {{'@type': string}} */ g) => g['@type']), ['WebPage', 'FAQPage']);
    const cfg = loadExample(slug);
    for (const q of graph[1].mainEntity) {
      assert.ok(cfg.faqs.some((/** @type {{q: string}} */ f) => f.q === q.name), 'FAQ schema only has questions that are on the page');
      assert.ok(html.includes(`<summary>${q.name}</summary>`));
    }
  });
}

test('sitemap, robots and canonical follow the config', () => {
  const html = read('laredo-crane-rental', 'index.html');
  assert.match(html, /<link rel="canonical" href="https:\/\/laredo-crane-rental\.example\/">/);
  assert.match(read('laredo-crane-rental', 'sitemap.xml'), /<loc>https:\/\/laredo-crane-rental\.example\/<\/loc>/);
  assert.equal(read('laredo-crane-rental', 'robots.txt'), 'User-agent: *\nDisallow: /\n', 'noindex site blocks crawlers');
  const tyler = read('tyler-septic-service', 'index.html');
  assert.doesNotMatch(tyler, /rel="canonical"/, 'no canonical while site_url is a placeholder');
  assert.match(read('tyler-septic-service', 'sitemap.xml'), /<urlset/);
});

test('an indexable site gets index meta, Allow and a Sitemap line', () => {
  const cfg = { ...loadExample('laredo-crane-rental'), example: false, noindex: false };
  const { dir, out: o } = tempSites({ 'live-one.json': cfg });
  const r = buildAll({ sitesDir: dir, outDir: o });
  assert.ok(r.ok, r.errors.join('\n'));
  const html = readFileSync(path.join(o, 'live-one', 'index.html'), 'utf8');
  assert.match(html, /content="index,follow"/);
  assert.doesNotMatch(html, /Example site\./);
  assert.match(readFileSync(path.join(o, 'live-one', 'robots.txt'), 'utf8'), /Allow: \/\nSitemap: https:\/\/laredo-crane-rental\.example\/sitemap\.xml/);
});

test('HTML in config text is escaped', () => {
  const cfg = { ...loadExample('laredo-crane-rental'), intro: '<script>alert(1)</script> "quoted"' };
  const { dir, out: o } = tempSites({ 'xss.json': cfg });
  const r = buildAll({ sitesDir: dir, outDir: o });
  assert.ok(r.ok, r.errors.join('\n'));
  const html = readFileSync(path.join(o, 'xss', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;alert\(1\)/);
});
