// Screenshots of every sample at 390 px (phone) and 1440 px (desktop), plus the preview index.
// Needs Playwright (pre-installed in the cloud sandbox; otherwise `npm i -D playwright`).
// Usage: node scripts/screenshots.js [--out dir] [--scale 2] [--full]
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveDir } from '../src/preview.js';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const val = (/** @type {string} */ k, /** @type {string} */ d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const outDir = path.resolve(val('--out', path.join(root, 'screenshots')));
const scale = Number(val('--scale', '2'));
const only = val('--only', '');
mkdirSync(outDir, { recursive: true });

const pw = 'playwright';
const { chromium } = require(pw);
const dist = path.join(root, 'dist');
const slugs = readdirSync(dist, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).filter((s) => !only || s.includes(only));
const { port, close } = await serveDir(dist);
const browser = await chromium.launch();
try {
  for (const slug of [...slugs, '']) {
    for (const [label, width, height] of /** @type {const} */ ([['mobile-390', 390, 844], ['desktop-1440', 1440, 900]])) {
      if (slug === '' && label === 'mobile-390') continue;
      const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: label === 'mobile-390' ? scale : Math.min(scale, 1.5), isMobile: width < 500, hasTouch: width < 500 });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${port}/${slug ? `${slug}/` : ''}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      const name = `${slug || 'preview-index'}-${label}.png`;
      await page.screenshot({ path: path.join(outDir, name), fullPage: true });
      console.log(`saved ${name}`);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  await close();
}
