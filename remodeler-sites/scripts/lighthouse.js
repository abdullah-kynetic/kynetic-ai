// Runs Lighthouse (mobile emulation, default throttling) against the local preview for every sample site.
// Usage: node scripts/lighthouse.js [--write] [--only slug]   (--write saves LIGHTHOUSE.md)
// Needs a Chrome binary: set CHROME_PATH, or it uses the Playwright Chromium in /opt/pw-browsers when present.
// Samples are noindex on purpose, so the "page is indexable" audit is skipped (it would fail by design).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveDir } from '../src/preview.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : '';

/** @returns {string | undefined} */
function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const base = '/opt/pw-browsers';
  if (!existsSync(base)) return undefined;
  for (const d of readdirSync(base).filter((n) => /^chromium-\d+$/.test(n))) {
    for (const rel of ['chrome-linux/chrome', 'chrome-linux64/chrome']) {
      const p = path.join(base, d, rel);
      if (existsSync(p)) return p;
    }
  }
  return undefined;
}

const chromePath = findChrome();
if (chromePath) process.env.CHROME_PATH = chromePath;
const { launch } = await import('chrome-launcher');
const lighthouse = (await import('lighthouse')).default;

const dist = path.join(root, 'dist');
const slugs = readdirSync(dist, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).filter((s) => !only || s.includes(only));
const { port, close } = await serveDir(dist);
const chrome = await launch({ chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu'], chromePath });
/** @type {Array<Record<string, any>>} */
const rows = [];
try {
  for (const slug of slugs) {
    const url = `http://127.0.0.1:${port}/${slug}/`;
    const run = await lighthouse(url, { port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'], skipAudits: ['is-crawlable'] });
    const lhr = /** @type {any} */ (run).lhr;
    const score = (/** @type {string} */ k) => Math.round(lhr.categories[k].score * 100);
    const m = (/** @type {string} */ k) => lhr.audits[k].displayValue;
    const template = (readFileSync(path.join(dist, slug, 'index.html'), 'utf8').match(/<body[^>]*class="t-(\w+)"/) || [])[1];
    rows.push({ slug, template, perf: score('performance'), a11y: score('accessibility'), bp: score('best-practices'), seo: score('seo'), lcp: m('largest-contentful-paint'), cls: m('cumulative-layout-shift'), tbt: m('total-blocking-time'), version: lhr.lighthouseVersion, ua: lhr.environment.hostUserAgent });
    const failed = Object.values(lhr.audits).filter((/** @type {any} */ a) => a.score !== null && a.score < 0.9 && a.scoreDisplayMode !== 'informative' && a.scoreDisplayMode !== 'notApplicable' && a.scoreDisplayMode !== 'manual').map((/** @type {any} */ a) => `${a.id}=${a.score}`);
    console.log(`${slug.padEnd(34)} perf ${rows.at(-1)?.perf}  a11y ${rows.at(-1)?.a11y}  bp ${rows.at(-1)?.bp}  seo ${rows.at(-1)?.seo}  LCP ${rows.at(-1)?.lcp}  CLS ${rows.at(-1)?.cls}  TBT ${rows.at(-1)?.tbt}${failed.length ? `\n    below 90: ${failed.join(', ')}` : ''}`);
  }
} finally {
  await chrome.kill();
  await close();
}
const bad = rows.filter((r) => [r.perf, r.a11y, r.bp, r.seo].some((s) => s < 90));
if (args.includes('--write')) {
  const date = new Date().toISOString().slice(0, 10);
  const md = `# Lighthouse results (mobile)

Run on ${date} with Lighthouse ${rows[0]?.version}, mobile emulation and default simulated throttling, against the local static preview (\`npm run build && npm run lighthouse\`) on a shared cloud container (${rows[0]?.ua}).
Samples are noindex by design, so the "page is indexable" audit is skipped; every other SEO audit counts. Scores vary a few points between runs and machines.

| Sample | Template | Performance | Accessibility | Best Practices | SEO | LCP | CLS | TBT |
|---|---|---|---|---|---|---|---|---|
${rows.map((r) => `| ${r.slug} | ${r.template} | ${r.perf} | ${r.a11y} | ${r.bp} | ${r.seo} | ${r.lcp} | ${r.cls} | ${r.tbt} |`).join('\n')}
`;
  writeFileSync(path.join(root, 'LIGHTHOUSE.md'), md);
  console.log('wrote LIGHTHOUSE.md');
}
if (bad.length) { console.error(`below 90 on some category: ${bad.map((r) => r.slug).join(', ')}`); process.exitCode = 1; }
