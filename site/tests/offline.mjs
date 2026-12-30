// Offline checks for the Kynetic Remodel homepage preview (KOS-105).
// Builds nothing itself: run `npm run build` first (or `npm run test:offline`, which does both).
// Serves dist/ from a local static server and drives it with Playwright.
//
// Network rules, enforced for every browser context in this file:
//   - only GET requests to the local server are real;
//   - every other request (analytics, fonts, n8n webhook, Cal.com slots/bookings, page navigation to cal.com)
//     is either answered by a fake registered in the test, or recorded as a violation and aborted;
//   - at the end of each browser block any recorded violation fails the test.
// Usage: node tests/offline.mjs   (CHROME_PATH overrides the browser binary)
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { load } from 'cheerio';

const SITE = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(SITE, 'dist');
const BOOKING = 'https://cal.com/abdullah-kyneticai/kynetic-ai-audit-call';
const exe = process.env.CHROME_PATH || ['/opt/pw-browsers/chromium', '/home/box/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome'].find(existsSync);

let failed = 0, total = 0;
const ok = (name, pass, info = '') => { total++; if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${info ? ' ' + info : ''}`); };

if (!existsSync(join(DIST, 'index.html'))) { console.error('dist/index.html missing: run `npm run build` in site/ first'); process.exit(2); }

// ---- local static server (no network beyond 127.0.0.1) -----------------------------------------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
function resolveFile(urlPath) {
  const p = normalize(decodeURIComponent(urlPath.split('?')[0])).replace(/^(\.\.[/\\])+/, '');
  for (const c of [join(DIST, p), join(DIST, p, 'index.html'), join(DIST, p + '.html')]) {
    if (c.startsWith(DIST) && existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}
const server = createServer((req, res) => {
  const f = req.method === 'GET' ? resolveFile(req.url) : null;
  if (!f) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// ---- link checker (pure function over built HTML, also run on a synthetic broken page) ---------
// Returns problems for internal links and in-page anchors; external links are only listed, never fetched.
export function checkLinks(html, pagePath = '/') {
  const $ = load(html);
  const ids = new Set($('[id]').map((_, e) => $(e).attr('id')).get());
  const problems = [], external = [];
  $('a[href]').each((_, a) => {
    const href = ($(a).attr('href') || '').trim();
    if (!href) { problems.push(`empty href`); return; }
    if (/^(mailto|tel):/.test(href)) { if (!/^(mailto:[^@\s]+@[^@\s]+\.[^@\s?]+|tel:\+?[\d]{7,})/.test(href)) problems.push(`malformed ${href}`); return; }
    if (/^https?:\/\//.test(href)) { external.push(href); return; }
    const u = new URL(href, 'http://x' + pagePath);
    if (u.hash && u.pathname === pagePath.replace(/\/?$/, '/').replace(/^\/$/, '/') && !ids.has(u.hash.slice(1))) { problems.push(`missing anchor ${href}`); return; }
    if (href.startsWith('#')) { if (href.length > 1 && !ids.has(href.slice(1))) problems.push(`missing anchor ${href}`); return; }
    if (!resolveFile(u.pathname)) problems.push(`broken internal ${href}`);
  });
  return { problems, external };
}

// ---- 1. static checks on the built homepage (index.astro, SiteNav, SiteFooter) -----------------
const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const $ = load(html);
{
  const sections = $('main > section').map((_, s) => $(s).attr('id')).get();
  ok('index.astro: seven sections in order', JSON.stringify(sections) === JSON.stringify(['hero', 'problems', 'project', 'how', 'territory', 'sample', 'book']), sections.join(','));
  ok('index.astro: exactly one H1', $('h1').length === 1, $('h1').text().trim());
  ok('index.astro: canonical, title and description present', !!$('link[rel=canonical]').attr('href') && /^Kynetic Remodel/.test($('title').text()) && ($('meta[name=description]').attr('content') || '').length > 40);
  ok('index.astro: eight problem cards', $('#problems .np-problems li').length === 8);

  const cal = $('a[href*="cal.com"]').map((_, a) => $(a).attr('href')).get();
  ok('booking: homepage has booking links (hero, final band)', cal.length >= 2, `found ${cal.length}`);
  ok('booking: every cal.com link is the existing event kynetic-ai-audit-call', cal.length > 0 && cal.every((h) => h === BOOKING), [...new Set(cal)].join(' | '));
  ok('booking: every booking link skips the audit overlay (data-no-overlay)', $('a[href*="cal.com"]').toArray().every((a) => $(a).attr('data-no-overlay') !== undefined));
  const otherBooking = $('a[href]').map((_, a) => $(a).attr('href')).get().filter((h) => /calendly|savvycal|cal\.com/.test(h) && h !== BOOKING);
  ok('booking: no other scheduling provider or event slug linked', otherBooking.length === 0, otherBooking.join(','));

  const { problems, external } = checkLinks(html, '/');
  ok('links: homepage internal links and anchors resolve', problems.length === 0, problems.join('; '));
  ok('links: external links limited to the booking event', external.every((h) => h === BOOKING), [...new Set(external)].join(','));

  // synthetic broken page: the checker must report each defect
  const bad = checkLinks('<main id="top"><a href="#nope">a</a><a href="/does-not-exist/">b</a><a href="/privacy">ok</a><a href="mailto:bad">m</a><a href="">e</a></main>', '/');
  ok('links: synthetic broken page is reported (anchor, internal, mailto, empty)', bad.problems.length === 4 && bad.problems.some((p) => p.includes('#nope')) && bad.problems.some((p) => p.includes('/does-not-exist/')) && bad.problems.some((p) => p.includes('mailto:bad')), bad.problems.join('; '));

  // SiteNav
  const navHrefs = $('.np-nav__links a').map((_, a) => $(a).attr('href')).get();
  ok('SiteNav: four section links, all land on real ids', navHrefs.length === 4 && navHrefs.every((h) => h.startsWith('#') ? $(h).length === 1 : $('#' + h.split('#')[1]).length === 1), navHrefs.join(','));
  ok('SiteNav: brand links home, CTA is the free custom project mailto', $('.np-nav__brand').attr('href') === '/' && /^mailto:/.test($('.np-nav__pill > a.np-btn').attr('href') || '') && /See your free custom project/.test($('.np-nav__pill > a.np-btn').text()));
  // SiteFooter
  const foot = $('footer nav a').map((_, a) => $(a).attr('href')).get();
  ok('SiteFooter: Home, Privacy, Terms links that resolve to built pages', JSON.stringify(foot) === JSON.stringify(['/', '/privacy', '/terms']) && !!resolveFile('/privacy') && !!resolveFile('/terms'), foot.join(','));
  ok('SiteFooter: brand line present', $('footer .np-nav__name').text().replace(/\s+/g, ' ').trim() === 'Kynetic Remodel, by Kynetic AI');

  // analytics / third-party scripts in the built output
  const ext = $('script[src]').map((_, s) => $(s).attr('src')).get().filter((s) => /^https?:|^\/\//.test(s));
  ok('network: no external script tags or analytics snippets in the built homepage', ext.length === 0 && !/gtag\(|googletagmanager|plausible|fbq\(|posthog|segment\.com|hotjar/i.test(html), ext.join(','));

  // audit-modal.ts / audit-lazy.ts constants (source-level, so a slug change in the overlay is caught too)
  const modalSrc = readFileSync(join(SITE, 'src/scripts/audit-modal.ts'), 'utf8');
  ok('audit-modal.ts: overlay books the same Cal event as the page links', /CAL_USER = 'abdullah-kyneticai'/.test(modalSrc) && /CAL_SLUG = 'kynetic-ai-audit-call'/.test(modalSrc));
  const lazySrc = readFileSync(join(SITE, 'src/scripts/audit-lazy.ts'), 'utf8');
  ok('audit-lazy.ts: honours data-no-overlay and targets the same Cal user', /abdullah-kyneticai/.test(lazySrc) && /data-no-overlay/.test(lazySrc));
}

// ---- 2. browser checks with a strict network guard ---------------------------------------------
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });

// Every context gets this guard. fakes() registers fakes AFTER the guard so they win (Playwright runs later routes first).
async function guarded(width = 1280) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  const log = { violations: [], localNonGet: [], fakeHits: [], pageErrors: [], consoleErrors: [] };
  await ctx.route('**/*', (r) => {
    const req = r.request(); const u = new URL(req.url());
    if (u.origin === base && req.method() === 'GET') return r.continue();
    if (u.origin === base) log.localNonGet.push(`${req.method()} ${req.url()}`);
    else log.violations.push(`${req.method()} ${req.url()}`);
    return r.abort();
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => log.pageErrors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) log.consoleErrors.push(m.text()); });
  return { ctx, page, log };
}
// Fakes for the three outbound calls the overlay can make. Each records what it received.
async function fakes(ctx, log, { webhookStatus = 200 } = {}) {
  const calls = { webhook: [], slots: 0, bookings: 0 };
  await ctx.route(/^https:\/\/n8n\.kyneticai\.com\/webhook\//, (r) => {
    calls.webhook.push(JSON.parse(r.request().postData() || '{}')); log.fakeHits.push('webhook');
    r.fulfill({ status: webhookStatus, contentType: 'application/json', body: '{"ok":true}' });
  });
  await ctx.route(/^https:\/\/api\.cal\.com\/v2\/slots/, (r) => {
    calls.slots++; log.fakeHits.push('slots');
    const q = new URL(r.request().url()).searchParams; const out = {};
    for (let d = new Date(q.get('start') + 'T12:00:00Z'); d <= new Date(q.get('end') + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
      const k = d.toISOString().slice(0, 10); if (![0, 6].includes(d.getUTCDay())) out[k] = [{ start: k + 'T09:00:00.000-08:00' }];
    }
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ status: 'success', data: out }) });
  });
  await ctx.route(/^https:\/\/api\.cal\.com\/v2\/bookings/, (r) => { calls.bookings++; log.fakeHits.push('bookings'); r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"status":"success","data":{}}' }); });
  return calls;
}
const noLeaks = (name, log) => ok(`${name}: no unmocked network call, no non-GET to the local server`, log.violations.length === 0 && log.localNonGet.length === 0, [...log.violations, ...log.localNonGet].join(' | '));
const openAuditViaHook = (page) => page.evaluate(() => { const b = document.createElement('button'); b.setAttribute('data-audit-open', ''); b.id = 'test-audit-open'; b.textContent = 'open'; document.body.append(b); b.click(); });
const hidden = (page) => page.evaluate(() => document.querySelector('.am').hidden);
const err = (page, n) => page.locator(`.am [data-step="${n}"] .am__err`).innerText();

// 2a. the guard itself: an unmocked request must be recorded
{
  const { ctx, page, log } = await guarded();
  await page.goto(base + '/');
  await page.evaluate(() => fetch('https://example.com/track', { method: 'POST', body: 'x' }).catch(() => {}));
  await page.evaluate(() => fetch('/local-post', { method: 'POST', body: 'x' }).catch(() => {}));
  ok('guard: an unmocked external POST and a local POST are both recorded as violations', log.violations.length === 1 && log.localNonGet.length === 1, JSON.stringify([log.violations, log.localNonGet]));
  await ctx.close();
}

// 2b. homepage load: page itself makes no outside requests, booking links are not clicked through
{
  const { ctx, page, log } = await guarded();
  await page.goto(base + '/', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  ok('homepage: loads with no page errors or console errors', log.pageErrors.length === 0 && log.consoleErrors.length === 0, [...log.pageErrors, ...log.consoleErrors].join(' | '));
  noLeaks('homepage load (idle lazy-load of the overlay chunk included)', log);
  const hrefs = await page.locator('a[href*="cal.com"]').evaluateAll((as) => as.map((a) => a.href));
  ok('homepage (rendered): booking links all point at kynetic-ai-audit-call', hrefs.length >= 2 && hrefs.every((h) => h === BOOKING), hrefs.join(','));
  // clicking a "Book a call" link must not open the overlay (it is a plain navigation, which the guard aborts and records)
  await page.locator('#hero a[data-no-overlay]').evaluate((a) => a.addEventListener('click', (e) => e.preventDefault(), { once: true }));
  await page.locator('#hero a[data-no-overlay]').click();
  await page.waitForTimeout(400);
  ok('audit-lazy: Book a call (data-no-overlay) does not open the overlay', (await page.locator('.am').count()) === 0 || (await hidden(page)));
  await ctx.close();
}

// 2c. audit-lazy: a click that beats the lazy load waits for the chunk, then opens the dialog
{
  const { ctx, page, log } = await guarded();
  await fakes(ctx, log);
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { const b = document.createElement('button'); b.setAttribute('data-audit-open', ''); b.id = 'early'; document.body.append(b); b.click(); });
  await page.waitForSelector('.am:not([hidden])', { timeout: 5000 }).catch(() => {});
  ok('audit-lazy: early click on [data-audit-open] loads the overlay and opens it', !!(await page.locator('.am:not([hidden])').count()));
  ok('audit-lazy: overlay chunk loaded once (one .am in the DOM)', (await page.locator('.am').count()) === 1);
  noLeaks('audit-lazy', log);
  await ctx.close();
}

// 2d. audit-modal: open and close every way, with fakes for all outbound calls
{
  const { ctx, page, log } = await guarded();
  const calls = await fakes(ctx, log);
  await page.goto(base + '/', { waitUntil: 'load' });
  await page.waitForTimeout(800);
  await openAuditViaHook(page);
  await page.waitForTimeout(400);
  ok('dialog: opens on the contact step with dialog semantics', await page.locator('.am__card[role=dialog][aria-modal=true]').isVisible() && await page.locator('.am [data-step="1"]').isVisible() && await page.evaluate(() => document.documentElement.classList.contains('am-lock')));
  await page.locator('.am__x').click();
  ok('dialog: Close button closes it and releases the scroll lock', (await hidden(page)) && !(await page.evaluate(() => document.documentElement.classList.contains('am-lock'))));
  await openAuditViaHook(page); await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  ok('dialog: Escape closes it', await hidden(page));
  await openAuditViaHook(page); await page.waitForTimeout(200);
  await page.locator('.am__scrim').click({ position: { x: 5, y: 5 } });
  ok('dialog: clicking the scrim closes it', await hidden(page));
  await page.evaluate(() => { location.hash = '#audit'; }); await page.waitForTimeout(300);
  ok('dialog: #audit hash opens it', !(await hidden(page)));
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.querySelector('.kn-skip').click()); await page.waitForTimeout(300);
  ok('dialog: skip link opens it (and does not jump to #book)', !(await hidden(page)));
  await page.keyboard.press('Escape');
  ok('dialog: opening and closing sent nothing (no webhook, no booking)', calls.webhook.length === 0 && calls.bookings === 0, `webhook=${calls.webhook.length} bookings=${calls.bookings}`);
  noLeaks('dialog open/close', log);
  ok('dialog: no page or console errors', log.pageErrors.length === 0 && log.consoleErrors.length === 0, [...log.pageErrors, ...log.consoleErrors].join(' | '));
  await ctx.close();
}

// 2e. invalid synthetic input on every step; nothing may be sent
{
  const { ctx, page, log } = await guarded();
  const calls = await fakes(ctx, log);
  await page.goto(base + '/', { waitUntil: 'load' });
  await page.evaluate(() => localStorage.clear());
  await openAuditViaHook(page); await page.waitForTimeout(400);
  const s1 = page.locator('.am [data-step="1"]');
  const submit1 = async () => { await s1.locator('button[type=submit]').click(); await page.waitForTimeout(150); };
  const fill1 = async (name, phone, email) => { await s1.locator('[name=name]').fill(name); await s1.locator('[name=phone]').fill(phone); await s1.locator('[name=email]').fill(email); };
  await submit1();
  ok('invalid: empty step 1 asks for a name', /name/i.test(await err(page, 1)));
  await fill1('   ', '2015550123', 'a@b.co'); await submit1();
  ok('invalid: whitespace-only name rejected', /name/i.test(await err(page, 1)));
  await fill1('Test User', '12345', 'a@b.co'); await submit1();
  ok('invalid: phone with fewer than 7 digits rejected', /phone/i.test(await err(page, 1)));
  for (const bad of ['plain', 'a@b', 'a b@c.co', '@c.co', 'a@@c.co']) {
    await fill1('Test User', '2015550123', bad); await submit1();
    ok(`invalid: email "${bad}" rejected`, /email/i.test(await err(page, 1)) && await s1.isVisible());
  }
  await fill1('Test User', '2015550123', 'test@example.com'); await submit1();
  ok('valid: step 1 with synthetic data advances to step 2', await page.locator('.am [data-step="2"]').isVisible());
  const s2 = page.locator('.am [data-step="2"]');
  await s2.locator('button[type=submit]').click();
  ok('invalid: empty business name rejected on step 2', /business name/i.test(await err(page, 2)));
  await s2.locator('[name=company]').fill('A'); await s2.locator('button[type=submit]').click();
  ok('invalid: one-character business name rejected', /business name/i.test(await err(page, 2)));
  await s2.locator('[name=company]').fill('Test Co'); await s2.locator('button[type=submit]').click();
  const s3 = page.locator('.am [data-step="3"]');
  ok('valid: step 2 advances to step 3', await s3.isVisible());
  await s3.evaluate((f) => f.requestSubmit());
  ok('invalid: step 3 with nothing chosen asks to pick one', /pick one/i.test(await err(page, 3)));
  await s3.locator('.am__opt').last().click();
  await page.waitForTimeout(100);
  await s3.locator('.am__other button').click();
  ok('invalid: "Something else" with no text asks for the industry', /industry/i.test(await err(page, 3)));
  await s3.locator('[name=other]').fill('Pest control'); await s3.locator('.am__other button').click();
  await page.waitForTimeout(150);
  await page.locator('.am [data-step="4"] .am__opt').nth(1).click(); await page.waitForTimeout(500);
  const s5 = page.locator('.am [data-step="5"]');
  ok('valid: choice steps advance after a pick', await s5.isVisible());
  await s5.locator('button[type=submit]').click();
  ok('invalid: empty free-text answer rejected on step 5', /answer/i.test(await err(page, 5)));
  await s5.locator('[name=teamTime]').fill('x'); await s5.locator('button[type=submit]').click();
  ok('invalid: one-character free-text answer rejected', /answer/i.test(await err(page, 5)));
  ok('invalid input: nothing was sent while any answer was invalid', calls.webhook.length === 0 && calls.bookings === 0, `webhook=${calls.webhook.length}`);
  noLeaks('invalid input', log);
  ok('invalid input: no page or console errors', log.pageErrors.length === 0 && log.consoleErrors.length === 0, [...log.pageErrors, ...log.consoleErrors].join(' | '));
  await ctx.close();
}

// 2f. honeypot, full valid run to the fake webhook, and a failing webhook; no booking is ever confirmed
async function runFlow(page, { honeypot = false } = {}) {
  await page.goto(base + '/', { waitUntil: 'load' });
  await page.evaluate(() => localStorage.clear());
  await openAuditViaHook(page); await page.waitForTimeout(400);
  await page.locator('.am [name=name]').fill('Test Person');
  await page.locator('.am [name=phone]').fill('2015550123');
  await page.locator('.am [name=email]').fill('test@example.com');
  if (honeypot) await page.locator('.am [name=website]').evaluate((i) => { i.value = 'http://spam.invalid'; });
  await page.locator('.am [data-step="1"] button[type=submit]').click();
  await page.locator('.am [name=company]').fill('Test Co');
  await page.locator('.am [name=site]').fill('testco.example');
  await page.locator('.am [data-step="2"] button[type=submit]').click();
  await page.locator('.am [data-step="3"] .am__opt').first().click(); await page.waitForTimeout(500);
  await page.locator('.am [data-step="4"] .am__opt').first().click(); await page.waitForTimeout(500);
  await page.locator('.am [name=teamTime]').fill('Follow-ups');
  await page.locator('.am [data-step="5"] button[type=submit]').click();
  await page.locator('.am [name=fixFirst]').fill('One place to see leads');
  await page.locator('.am [data-step="6"] button[type=submit]').click();
  await page.locator('.am [data-step="7"] .am__opt').first().click(); // Under $5,000
  await page.waitForTimeout(900);
}
{
  const { ctx, page, log } = await guarded();
  const calls = await fakes(ctx, log);
  await runFlow(page);
  ok('flow (fakes): the application reaches the calendar step', await page.locator('.am [data-step="book"]').isVisible());
  const p = calls.webhook[0];
  ok('flow (fakes): exactly one fake webhook POST with the synthetic answers and lowBudget flag', calls.webhook.length === 1 && p.name === 'Test Person' && p.email === 'test@example.com' && p.phone === '2015550123' && p.company === 'Test Co' && p.lowBudget === true && p.source === 'audit-application', JSON.stringify(p && { n: p.name, lb: p.lowBudget, s: p.source }));
  ok('flow (fakes): slots were read from the fake Cal API, no booking was made', calls.slots >= 1 && calls.bookings === 0, `slots=${calls.slots} bookings=${calls.bookings}`);
  noLeaks('full valid flow', log);
  await ctx.close();
}
{
  const { ctx, page, log } = await guarded();
  const calls = await fakes(ctx, log);
  await runFlow(page, { honeypot: true });
  ok('honeypot: filled trap field sends nothing but still shows the calendar', calls.webhook.length === 0 && await page.locator('.am [data-step="book"]').isVisible());
  noLeaks('honeypot', log);
  await ctx.close();
}
{
  const { ctx, page, log } = await guarded();
  const calls = await fakes(ctx, log, { webhookStatus: 500 });
  await runFlow(page);
  ok('failure (fake webhook 500): shows the retry message and stays on the last step', /Something went wrong/i.test(await err(page, 7)) && await page.locator('.am [data-step="7"]').isVisible() && calls.webhook.length === 1);
  noLeaks('webhook failure', log);
  ok('failure: only the expected console error was logged', log.pageErrors.length === 0 && log.consoleErrors.every((e) => /audit application|500/.test(e)), log.consoleErrors.join(' | '));
  await ctx.close();
}

await browser.close();
server.close();
console.log(`\n${total - failed}/${total} passed`);
process.exit(failed ? 1 : 0);
