import { readFileSync, mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** A complete, valid config used as the base for tests. */
export function goodConfig() {
  return {
    example: true,
    noindex: true,
    service: 'Crane Rental',
    town: 'Laredo',
    state: 'TX',
    phone: '(956) 555-0100',
    site_url: 'https://laredo-crane-rental.example/',
    intro: 'Tell us what you need lifted.',
    services: [{ name: 'Mobile crane rental', description: 'Trucks and yards.' }],
    service_areas: ['Laredo', 'Zapata'],
    faqs: [{ q: 'Are you the crane company?', a: 'No. We are a referral service.' }],
  };
}

export function loadExample(name) {
  return JSON.parse(readFileSync(path.join(root, 'sites', `${name}.json`), 'utf8'));
}

/** Make a temp sites folder from {file: object|string}. */
export function tempSites(files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'rr-sites-'));
  for (const [name, value] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
  }
  const out = path.join(dir, 'out');
  mkdirSync(out);
  return { dir, out };
}
