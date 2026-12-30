// KOS-101: offline build and content checks for the five remodeler templates.
// Everything builds into a temp folder. Nothing is published and no network call is allowed (see no-network.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { networkAttempts, clearNetworkAttempts } from './no-network.js';
import { buildAll } from '../src/build.js';
import { validateConfig, normalizeConfig } from '../src/config.js';
import { TEMPLATE_NAMES } from '../src/templates/meta.js';
import { fromDemoCustomValues } from '../src/adapters/from-demo-custom-values.js';
import { root, tmp, sample, page, buildClients, TEMPLATES, SAMPLE_BY_TEMPLATE } from './helpers.js';
import { checkLinks, checkAlt, checkAssetsListed, checkFontFolderMatchesAssets } from './offline-helpers.js';
import { validateAgainstSchema } from './mini-schema.js';

const assetsMd = readFileSync(path.join(root, 'ASSETS.md'), 'utf8');
const schema = JSON.parse(readFileSync(path.join(root, 'schema', 'site.schema.json'), 'utf8'));
const out = path.join(tmp(), 'dist');
const built = buildAll({ clientsDir: path.join(root, 'clients'), outDir: out });
const slugs = Object.values(SAMPLE_BY_TEMPLATE);
/** @param {string} s */
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

test('network guard blocks fetch, http, https, sockets and dns', async () => {
  await assert.rejects(async () => fetch('https://example.com/'), /network call blocked/);
  const http = (await import('node:http')).default;
  const https = (await import('node:https')).default;
  assert.throws(() => http.get('http://127.0.0.1/'), /network call blocked/);
  assert.throws(() => https.request('https://example.com/'), /network call blocked/);
  const net = (await import('node:net')).default;
  assert.throws(() => net.connect(80, '127.0.0.1'), /network call blocked/);
  assert.ok(networkAttempts.length >= 4);
  clearNetworkAttempts();
});

test('all five templates build locally into a temp folder, one site per template', () => {
  assert.deepEqual(built.errors, []);
  assert.deepEqual(built.warnings, []);
  assert.equal(built.ok, true);
  const byTemplate = new Map(built.built.filter((b) => b.isSample).map((b) => [b.template, b.slug]));
  assert.deepEqual([...byTemplate.keys()].sort(), [...TEMPLATES].sort());
  for (const t of TEMPLATES) assert.equal(byTemplate.get(t), SAMPLE_BY_TEMPLATE[/** @type {keyof typeof SAMPLE_BY_TEMPLATE} */ (t)]);
  assert.deepEqual([...TEMPLATE_NAMES].sort(), [...TEMPLATES].sort(), 'template list in code matches the five named in the tests');
});

test('each valid sample renders its own business name and booking link', () => {
  for (const [t, name] of Object.entries(SAMPLE_BY_TEMPLATE)) {
    const cfg = sample(name);
    const html = page(out, name);
    assert.ok(html.includes(esc(cfg.business.name)), `${t}: business name "${cfg.business.name}" on page`);
    assert.match(html, new RegExp(`<title>[^<]*${esc(cfg.business.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), `${t}: name in <title>`);
    const n = normalizeConfig(cfg);
    assert.ok(html.includes(`href="${n.derived.ctaHref}"`), `${t}: booking link ${n.derived.ctaHref}`);
    if (cfg.cta.booking_url) assert.ok(html.includes(`href="${esc(cfg.cta.booking_url)}"`), `${t}: external booking url used`);
    else assert.match(html, /\bid="quote"/, `${t}: no booking_url so buttons must point at an on-page #quote form`);
    assert.ok(html.includes(`href="tel:${n.contact.phone.tel}"`), `${t}: phone link`);
    // other samples' names must not leak into this page
    for (const [, other] of Object.entries(SAMPLE_BY_TEMPLATE)) {
      if (other === name) continue;
      assert.ok(!html.includes(esc(sample(other).business.name)), `${t}: page contains another sample's name`);
    }
  }
});

test('synthetic config missing its business name is rejected with a clear error (validate and build)', async () => {
  const c = sample('fernhollow-design-build');
  delete c.business.name;
  const v = validateConfig(c, 'broken.json');
  assert.deepEqual(v.errors, ['broken.json: business.name is required']);

  const c2 = sample('fernhollow-design-build');
  c2.business = { tagline: 'no name here' };
  assert.deepEqual(validateConfig(c2, 'broken.json').errors, ['broken.json: business.name is required']);

  const c3 = sample('fernhollow-design-build');
  c3.business.name = '   ';
  assert.deepEqual(validateConfig(c3, 'broken.json').errors, ['broken.json: business.name is required'], 'whitespace-only name');

  const { result, outDir } = await buildClients({ broken: c, good: sample('steelgrid-builders') });
  assert.equal(result.ok, false);
  assert.deepEqual(result.errors, ['broken.json: business.name is required']);
  assert.equal(existsSync(path.join(outDir, 'good', 'index.html')), false, 'nothing is written when any client fails');
});

test('every required top-level field, missing, is rejected by config.js and by the schema file', () => {
  for (const key of schema.required) {
    const c = sample('hartwell-daughters-remodeling');
    delete c[key];
    const fromCode = validateConfig(c, 'x.json').errors;
    const fromSchema = validateAgainstSchema(schema, c);
    assert.ok(fromCode.length > 0, `config.js accepted a config without "${key}"`);
    assert.ok(fromSchema.some((e) => e.includes(`$.${key}: is required`)), `schema did not flag "${key}"`);
  }
});

test('schema: valid samples pass, template enum and nested required fields agree with config.js', () => {
  assert.deepEqual(schema.properties.template.enum, TEMPLATE_NAMES);
  for (const name of Object.values(SAMPLE_BY_TEMPLATE)) assert.deepEqual(validateAgainstSchema(schema, sample(name)), [], name);
  assert.equal(schema.additionalProperties, false);
  /** @type {Array<[string, (c: any) => void]>} */
  const cases = [
    ['business.name', (c) => { delete c.business.name; }],
    ['contact.phone.display', (c) => { delete c.contact.phone.display; }],
    ['cta.primary', (c) => { delete c.cta.primary; }],
    ['hero.headline', (c) => { delete c.hero.headline; }],
    ['seo.site_url', (c) => { delete c.seo.site_url; }],
    ['template', (c) => { c.template = 'fancy'; }],
    ['colors.primary', (c) => { c.colors = { primary: 'red' }; }],
    ['services', (c) => { c.services = []; }],
  ];
  for (const [label, mutate] of cases) {
    const c = sample('steelgrid-builders');
    mutate(c);
    assert.ok(validateConfig(c, 'x.json').errors.length > 0, `config.js should reject ${label}`);
    assert.ok(validateAgainstSchema(schema, c).length > 0, `schema should reject ${label}`);
  }
  const extra = sample('steelgrid-builders');
  extra.unknown_field = true;
  assert.ok(validateAgainstSchema(schema, extra).some((e) => e.includes('unknown_field')), 'schema rejects unknown top-level keys');
});

// Known defect D1 (reported, not fixed): config.js rejects rating_summary.rating outside 1-5 and count below 1,
// but site.schema.json has no minimum/maximum on them, so a schema-based editor would accept rating 9.
test('schema: rating_summary range matches config.js (1 to 5, count 1 or more)', { todo: 'DEFECT D1: schema has no min/max for rating_summary' }, () => {
  const c = sample('steelgrid-builders');
  c.rating_summary = { rating: 9, count: 3 };
  assert.ok(validateConfig(c, 'x.json').errors.length > 0, 'config.js rejects it');
  assert.ok(validateAgainstSchema(schema, c).length > 0, 'schema should reject it too');
  c.rating_summary = { rating: 4.5, count: 0 };
  assert.ok(validateAgainstSchema(schema, c).length > 0, 'schema should reject count 0');
});

test('schema property list covers every key the five samples use', () => {
  /** @param {any} value @param {any} node @param {string} at @param {string[]} gaps */
  const walk = (value, node, at, gaps) => {
    if (node && node.$ref) node = schema.$defs[String(node.$ref).replace('#/$defs/', '')];
    if (node && node.oneOf) node = node.oneOf.find((/** @type {any} */ n) => n.type === (Array.isArray(value) ? 'array' : typeof value)) || node.oneOf[0];
    if (Array.isArray(value)) return value.forEach((v, i) => walk(v, node && node.items, `${at}[${i}]`, gaps));
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        const child = node && node.properties && node.properties[k];
        if (!child) { if (node && node.properties) gaps.push(`${at}.${k}`); continue; }
        walk(v, child, `${at}.${k}`, gaps);
      }
    }
  };
  /** @type {string[]} */
  const gaps = [];
  for (const name of Object.values(SAMPLE_BY_TEMPLATE)) walk(sample(name), schema, name, gaps);
  assert.deepEqual(gaps, []);
});

test('adapter output passes the schema and builds for every template without leaking network calls', async () => {
  const cv = {
    business: { name: 'Offline Test Remodeling', owner_first_name: 'Sam', logo_data_uri: null, colors: { primary: '#224466', accent: '#cc5500', background: '#ffffff', text: '#1a1a1a', dark: '#101820' }, phone_display: '(214) 555-0100', city: 'Plano', metro: 'Dallas, TX', specialties: ['Kitchens', 'Bathrooms'], project_photos: [] },
    cta_url: 'https://www.kyneticai.com', meta: { is_sample: true },
  };
  /** @type {Record<string, Record<string, any>>} */
  const clients = {};
  for (const t of TEMPLATES) {
    const { config } = fromDemoCustomValues(cv, { template: t });
    assert.deepEqual(validateAgainstSchema(schema, config), [], `adapter config for ${t} violates the schema`);
    clients[`adapter-${t}`] = config;
  }
  const { result, outDir } = await buildClients(clients);
  assert.deepEqual(result.errors, []);
  for (const t of TEMPLATES) {
    const html = page(outDir, `adapter-${t}`);
    assert.ok(html.includes('Offline Test Remodeling'));
    assert.ok(html.includes('href="https://www.kyneticai.com"'), `${t}: booking link from adapter`);
  }
  assert.throws(() => fromDemoCustomValues({ business: { phone_display: '(214) 555-0100', metro: 'Dallas, TX' } }, { template: 'luxury' }), /business\.name/);
});

test('links: every built page has no broken local links, anchors or file references', () => {
  for (const slug of [...slugs]) {
    assert.deepEqual(checkLinks(page(out, slug), path.join(out, slug)), [], slug);
  }
  assert.deepEqual(checkLinks(readFileSync(path.join(out, 'index.html'), 'utf8'), out), [], 'preview index');
});

test('links: the checker itself catches broken anchors, missing files, empty and unsafe links', () => {
  const dir = tmp();
  mkdirSync(path.join(dir, 'assets'));
  writeFileSync(path.join(dir, 'assets', 'ok.svg'), '<svg/>');
  const html = [
    '<a href="#present">a</a><div id="present"></div>',
    '<a href="#missing">b</a>', '<a href="">c</a>', '<a href="#">d</a>', '<a href="javascript:void(0)">e</a>',
    '<a href="http://insecure.example">f</a>', '<a href="tel:12">g</a>', '<a href="mailto:nobody">h</a>',
    '<img src="assets/ok.svg" alt="ok"><img src="assets/gone.svg" alt="x">',
    '<img srcset="assets/ok.svg 1x, assets/gone2.webp 2x" alt="y">', '<style>a{background:url(fonts/gone.woff2)}</style>',
    '<a href="https://example.com/never-fetched">external is listed, not fetched</a>',
  ].join('');
  const problems = checkLinks(html, dir).join('\n');
  for (const expect of ['anchor #missing', 'empty reference', 'bare "#"', 'javascript:', 'insecure http://', 'bad tel', 'bad mailto', 'assets/gone.svg', 'assets/gone2.webp', 'fonts/gone.woff2']) assert.ok(problems.includes(expect), `expected a problem mentioning ${expect}`);
  assert.ok(!problems.includes('ok.svg'));
  assert.ok(!problems.includes('never-fetched'));
});

test('alt text: every image on every built page has descriptive alt text', () => {
  for (const slug of slugs) {
    const html = page(out, slug);
    assert.ok((html.match(/<img\b/g) || []).length > 3, `${slug} has images`);
    assert.deepEqual(checkAlt(html), [], slug);
  }
});

test('alt text: the checker flags missing, empty and whitespace alt, and accepts marked-decorative images', () => {
  const problems = checkAlt('<img src="a.png"><img src="b.png" alt=""><img src="c.png" alt="  "><img src="d.png" alt="" aria-hidden="true"><img src="e.png" alt="A kitchen" >');
  assert.equal(problems.length, 3);
  assert.match(problems[0], /a\.png: no alt/);
  assert.match(problems[1], /b\.png: empty alt/);
});

test('alt text: a synthetic config with image objects but no alt still builds with alt text from the page content', async () => {
  const c = sample('marlow-haus-studio');
  c.projects = c.projects.map((/** @type {any} */ p) => ({ ...p, image: { src: 'placeholder:kitchen' } }));
  const { result, outDir } = await buildClients({ c });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(checkAlt(page(outDir, 'c')), []);
});

test('assets: every font and image each built site ships is listed in ASSETS.md', () => {
  for (const slug of slugs) assert.deepEqual(checkAssetsListed(path.join(out, slug), assetsMd), [], slug);
});

// Known defect D2 (reported, not fixed): src/fonts/cormorant-garamond-latin-400-normal.woff2 ships in the repo but is
// not listed in ASSETS.md (and no template loads it). Remove the file or add it to the table.
test('assets: every font file in src/fonts is listed in ASSETS.md and every listed font exists', { todo: 'DEFECT D2: cormorant-garamond-latin-400-normal.woff2 not in ASSETS.md' }, () => {
  assert.deepEqual(checkFontFolderMatchesAssets(path.join(root, 'src', 'fonts'), assetsMd), []);
});

test('assets: fonts that built pages actually load are all listed (so D2 is an unused file, not a shipped one)', () => {
  for (const slug of slugs) {
    for (const f of readdirSync(path.join(out, slug, 'fonts'))) assert.ok(assetsMd.includes(f), `${slug}: ${f}`);
  }
  assert.ok(!slugs.some((s) => existsSync(path.join(out, s, 'fonts', 'cormorant-garamond-latin-400-normal.woff2'))), 'D2 file is not shipped by any sample');
});

test('assets: the checker flags unlisted fonts, unlisted client images and unlisted placeholder kinds', () => {
  const dir = tmp();
  mkdirSync(path.join(dir, 'fonts'));
  mkdirSync(path.join(dir, 'assets'));
  writeFileSync(path.join(dir, 'fonts', 'mystery-font.woff2'), 'x');
  writeFileSync(path.join(dir, 'assets', 'zz-kitchen-photo.jpg'), 'x');
  writeFileSync(path.join(dir, 'assets', 'ph-garage.svg'), '<svg/>');
  writeFileSync(path.join(dir, 'assets', 'ph-portrait-before.svg'), '<svg/>');
  const problems = checkAssetsListed(dir, assetsMd).join('\n');
  assert.match(problems, /fonts\/mystery-font\.woff2 is not listed/);
  assert.match(problems, /assets\/zz-kitchen-photo\.jpg is not listed/);
  assert.match(problems, /no "placeholder:garage" row/);
  assert.match(problems, /portrait does not mention :before/);
  // a client image that IS listed passes
  const listed = `${assetsMd}\n| Acme | zz-kitchen-photo.jpg | client | client-owned |`;
  assert.doesNotMatch(checkAssetsListed(dir, listed).join('\n'), /zz-kitchen-photo\.jpg/);
});

test('assets: a synthetic client with a local photo is flagged until ASSETS.md lists it', async () => {
  const dir = tmp();
  const clientsDir = path.join(dir, 'clients');
  mkdirSync(clientsDir);
  const png = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
  png.writeUInt32BE(1200, 16);
  png.writeUInt32BE(800, 20);
  writeFileSync(path.join(clientsDir, 'kitchen-photo.png'), png);
  const c = sample('fernhollow-design-build');
  c.hero.image = { src: 'kitchen-photo.png', alt: 'Finished kitchen with white oak cabinets' };
  writeFileSync(path.join(clientsDir, 'acme.json'), JSON.stringify(c));
  const outDir = path.join(dir, 'dist');
  const r = buildAll({ clientsDir, outDir });
  assert.deepEqual(r.errors, []);
  const files = readdirSync(path.join(outDir, 'acme', 'assets'));
  const photo = files.find((f) => f.endsWith('.png'));
  assert.ok(photo, 'local photo copied into the build');
  assert.match(checkAssetsListed(path.join(outDir, 'acme'), assetsMd).join('\n'), new RegExp(`assets/${photo} is not listed`));
  assert.deepEqual(checkAlt(page(outDir, 'acme')), []);
});

test('remote image URLs are rejected, so a build cannot request anything over the network', async () => {
  const c = sample('steelgrid-builders');
  c.hero.image = 'https://images.example.com/kitchen.jpg';
  const { result } = await buildClients({ c });
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /remote URL/);
});

test('built output goes to the OS temp folder, not into the repo', () => {
  assert.ok(statSync(out).isDirectory());
  assert.ok(!path.resolve(out).startsWith(root + path.sep), `${out} is inside the repo`);
});

test('zero network attempts were made by any test in this file', () => {
  assert.deepEqual(networkAttempts, []);
});
