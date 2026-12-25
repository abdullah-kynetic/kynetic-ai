// Content checks for the homepage positioning and the niche pages, run against a local preview (npm run build && npm run preview).
// Usage: CHROME_PATH=/path/to/chrome node tests/pages.mjs   (BASE_URL defaults to http://localhost:4321)
import { chromium } from 'playwright-core';

const base = process.env.BASE_URL || 'http://localhost:4321';
const exe = process.env.CHROME_PATH || '/home/box/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
let failed = 0;
const ok = (name, pass, info = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name} ${info}`); };

async function open(path, width) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/^(?!http:\/\/localhost)/, (r) => r.abort());
  await page.goto(base + path, { waitUntil: 'load' });
  await page.waitForTimeout(1200);
  return { ctx, page, errors };
}

for (const width of [1440, 390]) {
  const tag = width > 800 ? 'desktop' : 'mobile';
  // Homepage
  {
    const { ctx, page, errors } = await open('/', width);
    const text = (await page.locator('body').innerText()).toLowerCase();
    ok(`${tag} home: Kynetic Remodel badge, brand line in header, footer and title`, (await page.locator('#hero .np-badge', { hasText: /^Kynetic Remodel/ }).count()) === 1 && (await page.locator('.np-nav__name').first().textContent()).replace(/\s+/g, ' ').trim() === 'Kynetic Remodel, by Kynetic AI' && (await page.locator('footer .np-nav__name').textContent()).replace(/\s+/g, ' ').trim() === 'Kynetic Remodel, by Kynetic AI' && (await page.locator('footer img[alt="Kynetic AI"]').count()) === 0 && (await page.title()).startsWith('Kynetic Remodel, by Kynetic AI'));
    ok(`${tag} home: nav button uses the locked CTA`, (await page.locator('.np-nav__pill > a.np-btn').textContent()).includes('See your free custom project'));
    ok(`${tag} home: Book a call links skip the overlay and no audit wording on the page`, (await page.locator('a[data-no-overlay]').count()) === 2 && !/ai audit|free audit/.test(text) && /speed to lead/.test(text) && !/instant lead reply|part of kynetic ai/.test(text) && !text.includes('contact you or your customers'));
    ok(`${tag} home: sample keeps its label, sources and estimate line`, (await page.locator('.np-compare__label').textContent()).trim() === 'Sample, made-up numbers' && (await page.locator('.np-compare__sources').count()) === 1);
    ok(`${tag} home: one H1 with the hook`, (await page.locator('h1').count()) === 1 && (await page.locator('h1').innerText()).trim() === 'We build it for you before you pay anything.');
    ok(`${tag} home: headline CTA is the free custom project, Cal is secondary`, (await page.locator('#hero a.np-btn--primary').textContent()).includes('See your free custom project') && (await page.locator('#hero a.np-btn--primary').getAttribute('href')).startsWith('mailto:') && (await page.locator('#hero a[href*="cal.com/abdullah-kyneticai"]').count()) === 1 && (await page.locator('#hero a.np-btn[href*="cal.com"]').count()) === 0);
    ok(`${tag} home: eight problems in remodeler wording`, (await page.locator('#problems .np-problems li').count()) === 8 && /estimate follow-up/.test(text) && /missed call text back/.test(text) && /past customer reactivation/.test(text) && /review requests/.test(text) && /room remodel preview site/.test(text));
    ok(`${tag} home: three-step ladder, 30 day fix half and half, managed AI team`, (await page.locator('#how .np-pillars li').count()) === 3 && /half is paid at the start and half when it is done/.test(text) && /kynetic runs your ai team/.test(text));
    ok(`${tag} home: one remodeler per 60 miles`, (await page.locator('#territory').textContent()).includes('One remodeler per 60 miles'));
    ok(`${tag} home: sample is labeled Sample, with the estimate line`, (await page.locator('#sample .np-badge').textContent()).trim() === 'Sample' && text.includes('estimates only, based on your audit numbers and industry benchmarks. not a guarantee. results vary.'));
    ok(`${tag} home: social placeholders, no real social links`, (await page.locator('.np-social li').count()) === 4 && (await page.locator('.np-social a').count()) === 0);
    ok(`${tag} home: no prices, no guarantees, no receptionist pitch, no em dashes, no consulting`, !/\$[\d,]+\s*(\/|per|a month)|nora|quentin|consulting|consultancy|ai receptionist|guarantee(?!\.)|—/i.test(text.replace('not a guarantee.', '')));
    ok(`${tag} home: no horizontal scroll`, !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
    ok(`${tag} home: no page errors`, errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  // Remodelers (hidden: only checked when the page is built with INCLUDE_NICHES=1)
  if (process.env.INCLUDE_NICHES === '1') {
    const { ctx, page, errors } = await open('/remodelers', width);
    ok(`${tag} remodelers: label and outcome H1`, (await page.locator('.np-hero .np-badge').textContent()).trim() === 'Done-for-you AI System for remodelers' && (await page.locator('h1').count()) === 1 && (await page.locator('h1').innerText()).trim() === 'We book remodelers 20% more appointments than last month in 30 days, or we work free until we do.');
    ok(`${tag} remodelers: noindex while draft`, (await page.locator('meta[name="robots"]').getAttribute('content')) === 'noindex, nofollow');
    ok(`${tag} remodelers: only Alex is Live, four add-ons with prices where mapped`, (await page.locator('.np-tag--live').count()) === 1 && (await page.locator('.np-addons li').count()) === 4 && (await page.locator('.np-addons__price', { hasText: '$2,500 + $500/mo' }).count()) === 1 && (await page.locator('.np-addons__price', { hasText: 'Scoped on your audit' }).count()) === 2);
    ok(`${tag} remodelers: animated Alex card present`, (await page.locator('.np-demo__steps li').count()) === 4);
    const cta = await page.locator('a.np-btn--primary').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    ok(`${tag} remodelers: every CTA goes to the qualifier, whose form posts to Cal`, cta.length >= 2 && cta.every((h) => h === '#book') && (await page.locator('form[data-qualifier]').getAttribute('action')).startsWith('https://cal.com/abdullah-kyneticai/'));
    ok(`${tag} remodelers: draft items are not in the DOM (todo, video, placeholders)`, (await page.locator('.np-pending, .np-video, .np-proof').count()) === 0);
    ok(`${tag} remodelers: guarantee shows the locked line and 4 terms, no 14-day wording`, (await page.locator('#guarantee .np-guarantee__wording').innerText()).trim() === 'We book remodelers 20% more appointments than last month in 30 days, or we work free until we do.' && (await page.locator('#guarantee .np-guarantee__terms li').count()) === 4 && !/14 days|14-day/i.test(await page.locator('body').innerText()));
    ok(`${tag} remodelers: honest results line, no case cards`, (await page.locator('.np-honest').count()) === 1 && (await page.locator('.np-case').count()) === 0);
    ok(`${tag} remodelers: worked example present`, (await page.locator('[data-leak-calc]').count()) === 1);
    ok(`${tag} remodelers: no horizontal scroll`, !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
    ok(`${tag} remodelers: no page errors`, errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
}
// Legal pages and the home page: no dead header anchors, no generic social links, no third-party font requests, no Framer leftovers.
for (const f of ['dist/index.html', 'dist/privacy/index.html', 'dist/terms/index.html', 'dist/confirmation/index.html', ...(process.env.INCLUDE_NICHES === '1' ? ['dist/remodelers/index.html'] : [])]) {
  const html = readFileSync(f, 'utf8');
  const bad = ['facebook.com', 'instagram.com', 'x.com"', 'threads.net', 'fonts.googleapis.com', '#journey', '#industries', '#plans', '#contact', 'framer'].filter((w) => html.includes(w));
  ok(`${f}: no dead anchors, social icons, Google Fonts or Framer leftovers`, bad.length === 0, bad.join(','));
}
// Built output scan: visible text and comments must not carry draft markers (form placeholder="" attributes are not text).
import { readFileSync } from 'node:fs';
import { load } from 'cheerio';
for (const f of ['dist/index.html', ...(process.env.INCLUDE_NICHES === '1' ? ['dist/remodelers/index.html'] : [])]) {
  const $ = load(readFileSync(new URL('../' + f, import.meta.url), 'utf8'));
  $('script, style').remove();
  const comments = [];
  $('*').contents().each((_, n) => { if (n.type === 'comment') comments.push(n.data); });
  const hay = ($('body').text() + ' ' + $('head title').text() + ' ' + $('meta[name=description]').attr('content') + ' ' + comments.join(' ')).toLowerCase();
  // "coming soon" and "page in progress" are intentional on the homepage industries cards only
  const words = ['todo', 'placeholder', '[draft', 'draft', 'goes here', 'client result', ...(f === 'dist/index.html' ? [] : ['coming soon', 'page in progress'])];
  const hits = words.filter((w) => hay.includes(w));
  ok(`${f}: no draft markers in text`, hits.length === 0, hits.join(','));
}
await browser.close();
process.exit(failed ? 1 : 0);
