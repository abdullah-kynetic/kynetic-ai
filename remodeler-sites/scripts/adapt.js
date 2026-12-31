// Usage: node scripts/adapt.js <custom-values.json> <template> [--state TX] [--site-url https://...] > clients/<name>.json
import { readFileSync } from 'node:fs';
import { fromDemoCustomValues } from '../src/adapters/from-demo-custom-values.js';

const [file, template, ...rest] = process.argv.slice(2);
if (!file || !template) {
  console.error('usage: node scripts/adapt.js <custom-values.json> <template> [--state TX] [--site-url https://...]');
  process.exit(2);
}
const val = (/** @type {string} */ k) => (rest.includes(k) ? rest[rest.indexOf(k) + 1] : undefined);
try {
  const { config, notes } = fromDemoCustomValues(JSON.parse(readFileSync(file, 'utf8')), { template, state: val('--state'), siteUrl: val('--site-url') });
  for (const n of notes) console.error(`note: ${n}`);
  console.log(JSON.stringify(config, null, 2));
} catch (e) {
  console.error(`error: ${/** @type {Error} */ (e).message}`);
  process.exit(1);
}
