// Dependency-free lint: syntax check, banned patterns, and no skipped tests.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** @param {string} dir @returns {string[]} */
function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const files = ['src', 'tests', 'scripts'].flatMap((d) => walk(path.join(root, d))).filter((f) => f.endsWith('.js'));
const problems = [];
for (const f of files) {
  const rel = path.relative(root, f);
  const syntax = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (syntax.status !== 0) problems.push(`${rel}: syntax error\n${syntax.stderr}`);
  const text = readFileSync(f, 'utf8');
  if (rel !== path.join('scripts', 'lint.js')) {
    if (/\b(test|it|describe)\.(skip|only|todo)\b/.test(text)) problems.push(`${rel}: skipped or focused test`);
    if (/\b(TODO|FIXME|TBD)\b/.test(text)) problems.push(`${rel}: unfinished marker`);
  }
  if (/\s+$/m.test(text.replace(/\n$/, '')) && /[ \t]+$/m.test(text)) problems.push(`${rel}: trailing whitespace`);
  if (text.includes('\u2014')) problems.push(`${rel}: em dash`);
  if (/\bconsole\.log\(.*(token|secret|password)/i.test(text)) problems.push(`${rel}: logs a secret-like value`);
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`lint ok (${files.length} files)`);
