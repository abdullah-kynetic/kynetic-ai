// Browser checks for every built site at 360, 768, 1024, 1200, 1280 and 1440 px: no external requests, no console errors or failed requests,
// no horizontal overflow, menu / slider / form-stub work from the keyboard. Needs Playwright (pre-installed in the sandbox).
// Usage: node scripts/browser-audit.js   (run "npm run build" first)
import { createRequire } from 'node:module';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveDir } from '../src/preview.js';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pw = 'playwright';
const { chromium } = require(pw);
const dist = path.join(root, 'dist');
const slugs = readdirSync(dist, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const { port, close } = await serveDir(dist);
const browser = await chromium.launch();
/** @type {string[]} */
const problems = [];
const bad = (/** @type {string} */ m) => { problems.push(m); console.log(`  PROBLEM ${m}`); };
try {
  for (const slug of [...slugs, '']) {
    for (const width of [360, 768, 1024, 1200, 1280, 1440]) {
      const label = `${slug || 'index'}@${width}`;
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width < 500, hasTouch: width < 500 });
      const page = await ctx.newPage();
      /** @type {string[]} */
      const external = [];
      page.on('request', (r) => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !r.url().startsWith('data:')) external.push(r.url()); });
      page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') bad(`${label} console ${m.type()}: ${m.text()}`); });
      page.on('pageerror', (e) => bad(`${label} page error: ${e.message}`));
      page.on('response', (r) => { if (r.status() >= 400) bad(`${label} HTTP ${r.status()} ${r.url()}`); });
      await page.goto(`http://127.0.0.1:${port}/${slug ? `${slug}/` : ''}`, { waitUntil: 'networkidle' });
      if (external.length) bad(`${label} external requests: ${external.join(', ')}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) bad(`${label} horizontal overflow of ${overflow}px`);
      if (slug && width >= 1200) {
        // desktop header must stay on one row (no wrapped nav, nothing pushed down)
        const box = await page.locator('header.hdr').boundingBox();
        if (box && box.height > 100) bad(`${label} header wraps (height ${Math.round(box.height)}px)`);
        const clash = await page.evaluate(() => { const hd = document.querySelector('header.hdr'); if (!hd) return false; const items = [...hd.querySelectorAll('.brand,.nav a,.hdr-end > *')].filter((e) => /** @type {HTMLElement} */ (e).offsetParent); const rs = items.map((e) => e.getBoundingClientRect()); for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) { const a = rs[i], b = rs[j]; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1 && !items[i].contains(items[j]) && !items[j].contains(items[i])) return true; } return false; });
        if (clash) bad(`${label} header items overlap`);
      }
      if (slug) {
        const h1 = await page.locator('h1').count();
        if (h1 !== 1) bad(`${label} has ${h1} h1`);
        if (width === 360) {
          // mobile menu: opens by click, closes with Escape, aria-expanded follows
          const btn = page.locator('.menu-btn');
          await btn.click();
          if ((await btn.getAttribute('aria-expanded')) !== 'true' || !(await page.locator('#nav').isVisible())) bad(`${label} menu did not open`);
          await page.keyboard.press('Escape');
          if ((await btn.getAttribute('aria-expanded')) !== 'false' || (await page.locator('#nav').isVisible())) bad(`${label} menu did not close on Escape`);
        }
        if (width === 1440) {
          const range = page.locator('.ba-range').first();
          if (await range.count()) {
            await range.focus();
            const before = await page.locator('.ba-stage').first().evaluate((e) => e.style.getPropertyValue('--pos'));
            await page.keyboard.press('ArrowRight');
            await page.keyboard.press('ArrowRight');
            const after = await page.locator('.ba-stage').first().evaluate((e) => e.style.getPropertyValue('--pos'));
            if (before === after) bad(`${label} slider did not respond to the keyboard (${before} -> ${after})`);
          }
        }
        if (width === 768) {
          const form = page.locator('form[data-stub]').first();
          await form.locator('input[name=name]').fill('Test Person');
          await form.locator('input[name=phone]').fill('2145550100');
          await form.locator('button[type=submit]').click();
          const msg = await form.locator('.form-done').innerText();
          if (!/Nothing was sent/.test(msg)) bad(`${label} form stub message missing`);
        }
      }
      await ctx.close();
    }
    console.log(`checked ${slug || 'preview index'}`);
  }
} finally {
  await browser.close();
  await close();
}
console.log(problems.length ? `${problems.length} problem(s)` : 'browser audit clean');
process.exitCode = problems.length ? 1 : 0;
