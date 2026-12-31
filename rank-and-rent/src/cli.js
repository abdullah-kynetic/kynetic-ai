// Usage: node src/cli.js [--sites sites] [--out dist]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAll } from './build.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
/** @param {string} flag @param {string} fallback */
function arg(flag, fallback) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

const sitesDir = path.resolve(arg('--sites', path.join(root, 'sites')));
const outDir = path.resolve(arg('--out', path.join(root, 'dist')));
const result = buildAll({ sitesDir, outDir, env: process.env });

for (const w of result.warnings) console.warn(`warning: ${w}`);
if (!result.ok) {
  console.error('Build failed. Nothing was written.');
  for (const e of result.errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`Built ${result.built.length} site(s) into ${outDir}:`);
for (const s of result.built) console.log(`  ${s}/index.html`);
