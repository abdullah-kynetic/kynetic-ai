import test from 'node:test';
import assert from 'node:assert/strict';
import { sample, SAMPLE_BY_TEMPLATE, TEMPLATES, buildClients, page, jsonLd } from './helpers.js';

test('config swap: changing ONE client file (name, phone, colours, a service, booking link) changes the page and JSON-LD', async () => {
  const before = sample(SAMPLE_BY_TEMPLATE.warm);
  const a = await buildClients({ client: before });
  const htmlA = page(a.outDir, 'client');

  const after = structuredClone(before);
  after.business.name = 'Zephyr Renovations Group';
  after.contact.phone = { display: '(940) 555-0999' };
  after.colors = { primary: '#123abc', accent: '#fedcba' };
  after.services[0] = { name: 'Zero-step shower rebuilds', description: 'Accessible bathing.' };
  after.cta.booking_url = 'https://cal.com/zephyr/visit';
  const b = await buildClients({ client: after });
  assert.deepEqual(b.result.errors, []);
  const htmlB = page(b.outDir, 'client');

  assert.notEqual(htmlA, htmlB);
  assert.doesNotMatch(htmlA, /Zephyr/);
  assert.match(htmlB, /Zephyr Renovations Group/);
  assert.match(htmlB, /\(940\) 555-0999/);
  assert.match(htmlB, /href="tel:\+19405550999"/);
  assert.match(htmlB, /--primary:#123abc/);
  assert.match(htmlB, /--accent:#fedcba/);
  assert.match(htmlB, /Zero-step shower rebuilds/);
  assert.match(htmlB, /href="https:\/\/cal\.com\/zephyr\/visit"/);
  assert.match((htmlB.match(/<title>([^<]*)<\/title>/) || [])[1], /^Zephyr Renovations Group/);
  assert.doesNotMatch((htmlB.match(/<head>[\s\S]*<\/head>/) || [''])[0].replace(/<style>[\s\S]*?<\/style>/, ''), /Hartwell/);
  assert.doesNotMatch(htmlB, /555-0128/);
  const ld = jsonLd(htmlB);
  assert.equal(ld.name, 'Zephyr Renovations Group');
  assert.equal(ld.telephone, '+19405550999');
  assert.ok(ld.hasOfferCatalog.itemListElement.some((/** @type {any} */ o) => o.itemOffered.name === 'Zero-step shower rebuilds'));
});

test('same client data renders through all 5 templates by changing only the "template" field', async () => {
  const base = sample(SAMPLE_BY_TEMPLATE.leadgen);
  const clients = Object.fromEntries(TEMPLATES.map((t) => [`same-${t}`, { ...structuredClone(base), template: t }]));
  const { result, outDir } = await buildClients(clients);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  const designs = new Set();
  for (const t of TEMPLATES) {
    const html = page(outDir, `same-${t}`);
    assert.match(html, new RegExp(`class="t-${t}"`));
    // same content in every design
    for (const must of ['Pinecrest Kitchen &amp; Bath Pros', '(682) 555-0191', 'Kitchen remodeling', 'Bathroom remodeling', 'Flooring', 'Is the quote really free?', 'Pantego', 'Kitchen, before and after']) assert.ok(html.includes(must), `${t} should contain ${must}`);
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1);
    assert.equal(jsonLd(html).name, 'Pinecrest Kitchen & Bath Pros');
    designs.add((html.match(/<style>([\s\S]*?)<\/style>/) || [])[1]);
  }
  assert.equal(designs.size, 5, 'five distinct stylesheets');
});

