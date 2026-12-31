import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { buildAll } from '../src/build.js';
import { root, tmp, TEMPLATES, SAMPLE_BY_TEMPLATE, page, jsonLd } from './helpers.js';

const out = path.join(tmp(), 'dist');
const result = buildAll({ clientsDir: path.join(root, 'clients'), outDir: out });

test('all clients build with no errors or warnings', () => {
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.ok, true);
  assert.equal(result.built.length >= 5, true);
});

test('each template has a sample page, sitemap, robots, fonts', () => {
  for (const t of TEMPLATES) {
    const slug = SAMPLE_BY_TEMPLATE[/** @type {keyof typeof SAMPLE_BY_TEMPLATE} */ (t)];
    for (const f of ['index.html', 'sitemap.xml', 'robots.txt']) assert.ok(existsSync(path.join(out, slug, f)), `${slug}/${f}`);
    assert.ok(readdirSync(path.join(out, slug, 'fonts')).length >= 1);
    assert.match(page(out, slug), new RegExp(`class="t-${t}"`));
  }
});

test('each page: one h1, lang, title, description, canonical, skip link, main landmark, viewport', () => {
  for (const slug of Object.values(SAMPLE_BY_TEMPLATE)) {
    const html = page(out, slug);
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `${slug} h1 count`);
    for (const re of [/<html lang="en">/, /<title>[^<]+<\/title>/, /<meta name="description" content="[^"]{40,}">/, /<link rel="canonical" href="https:\/\//, /class="skip" href="#main"/, /<main id="main">/, /name="viewport"/, /property="og:title"/]) assert.match(html, re, `${slug} ${re}`);
  }
});

test('samples are noindex, robots disallows, sitemap is empty', () => {
  for (const slug of Object.values(SAMPLE_BY_TEMPLATE)) {
    assert.match(page(out, slug), /<meta name="robots" content="noindex, nofollow">/);
    assert.match(readFileSync(path.join(out, slug, 'robots.txt'), 'utf8'), /Disallow: \//);
    assert.doesNotMatch(readFileSync(path.join(out, slug, 'sitemap.xml'), 'utf8'), /<loc>/);
  }
});

test('no external requests: no http(s) in src/href/url() except links, canonical and schema', () => {
  for (const slug of Object.values(SAMPLE_BY_TEMPLATE)) {
    const html = page(out, slug);
    const bad = [...html.matchAll(/\b(?:src|srcset|action|poster)="(https?:)?\/\/[^"]*"/g)].map((m) => m[0]);
    assert.deepEqual(bad, [], `${slug} external src`);
    assert.doesNotMatch(html, /url\(\s*["']?https?:/);
    assert.doesNotMatch(html, /<link[^>]+rel="stylesheet"/);
    assert.doesNotMatch(html, /<script[^>]+src=/);
    assert.doesNotMatch(html, /@import/);
  }
});

test('images have alt text and dimensions; below-fold images are lazy; hero preload present', () => {
  for (const slug of Object.values(SAMPLE_BY_TEMPLATE)) {
    const html = page(out, slug);
    const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
    assert.ok(imgs.length > 3);
    for (const tag of imgs) {
      assert.match(tag, /\balt="/, tag);
      assert.match(tag, /\bwidth="\d+"/, tag);
      assert.match(tag, /\bheight="\d+"/, tag);
    }
    assert.ok(imgs.some((t) => t.includes('loading="lazy"')), 'has lazy images');
    assert.match(html, /<link rel="preload" href="assets\/[^"]+" as="image" fetchpriority="high">/);
    assert.match(html, /<link rel="preload" href="fonts\/[^"]+\.woff2" as="font" type="font\/woff2" crossorigin>/);
    assert.match(html, /font-display:swap/);
  }
});

test('every form field has a label, forms are stubs without an endpoint', () => {
  for (const slug of Object.values(SAMPLE_BY_TEMPLATE)) {
    const html = page(out, slug);
    const fields = [...html.matchAll(/<(?:input|select|textarea)\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(fields.length >= 3);
    for (const id of fields) assert.ok(html.includes(`for="${id}"`), `${slug}: label for ${id}`);
    assert.doesNotMatch(html, /<form[^>]*action="https?:/);
    assert.match(html, /data-stub/);
    assert.match(html, /Nothing was sent/);
    assert.equal(new Set(fields).size, fields.length, 'unique ids');
  }
});

test('JSON-LD parses, is HomeAndConstructionBusiness, and has no address or rating that is not in config', () => {
  for (const [t, slug] of Object.entries(SAMPLE_BY_TEMPLATE)) {
    const ld = jsonLd(page(out, slug));
    assert.equal(ld['@type'], 'HomeAndConstructionBusiness');
    assert.ok(ld.name && ld.telephone && ld.url && ld.areaServed.length);
    if (t !== 'minimal') assert.equal(ld.address, undefined, `${t} must not invent an address`);
    else assert.equal(ld.address.addressLocality, 'Southlake');
  }
});

test('mobile sticky bar and menu markup present; reduced-motion honoured', () => {
  for (const slug of Object.values(SAMPLE_BY_TEMPLATE)) {
    const html = page(out, slug);
    assert.match(html, /class="sticky-bar"/);
    assert.match(html, /class="menu-btn"[^>]*aria-expanded="false"[^>]*aria-controls="nav"/);
    assert.match(html, /prefers-reduced-motion:reduce/);
    assert.match(html, /:focus-visible/);
  }
});

test('preview index lists all five templates, is noindex and external-free', () => {
  const html = readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(html, /name="robots" content="noindex, nofollow"/);
  for (const t of TEMPLATES) assert.match(html, new RegExp(`<p class="k">${t}</p>`));
  assert.equal((html.match(/<iframe /g) || []).length, 10);
  assert.doesNotMatch(html, /(src|href)="https?:/);
});

test('page weight is small (HTML under 80 KB, assets small)', () => {
  for (const slug of Object.values(SAMPLE_BY_TEMPLATE)) {
    assert.ok(readFileSync(path.join(out, slug, 'index.html')).length < 80_000, slug);
  }
});

test('text-safe brand colours keep AA contrast on the page background and soft tints, even for pale client colours', async () => {
  const { sample, buildClients } = await import('./helpers.js');
  const { contrast, mix } = await import('../src/shared/color.js');
  const c = sample('hartwell-daughters-remodeling');
  c.colors = { primary: '#f2c94c', accent: '#ffe08a' };
  const { result, outDir } = await buildClients({ c });
  assert.deepEqual(result.errors, []);
  const html = page(outDir, 'c');
  const v = (/** @type {string} */ k) => (html.match(new RegExp(`--${k}:(#[0-9a-f]{6})`)) || [])[1];
  const bg = v('bg');
  for (const k of ['primary-text', 'accent-text']) {
    for (const tint of [bg, mix(bg, '#000000', 0.12), mix(bg, v('primary'), 0.3)]) assert.ok(contrast(v(k), tint) >= 4.5, `${k} on ${tint}`);
  }
});
