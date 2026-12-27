// npm run build: builds every client file and the preview index.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAll } from './build.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (/** @type {string} */ name, /** @type {string} */ fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? path.resolve(args[i + 1]) : fallback;
};
const res = buildAll({ clientsDir: opt('--clients', path.join(root, 'clients')), outDir: opt('--out', path.join(root, 'dist')), env: process.env });
for (const w of res.warnings) console.warn(`warning: ${w}`);
if (!res.ok) {
  for (const e of res.errors) console.error(`error: ${e}`);
  console.error(`build failed with ${res.errors.length} error(s)`);
  process.exit(1);
}
for (const b of res.built) console.log(`built ${b.slug} (${b.template}${b.isSample ? ', sample' : ''})`);
console.log(`done: ${res.built.length} site(s) + preview index in ${path.relative(process.cwd(), opt('--out', path.join(root, 'dist'))) || '.'}`);
