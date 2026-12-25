import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildChecks } from '@/server/problem-scan/card';
import { detect } from '@/server/problem-scan/detector';
import { collectPageSpeed, parsePageSpeed } from '@/server/problem-scan/pagespeed';
import type { CertFetcher, PassiveFetcher, PassivePage } from '@/server/problem-scan/passive';
import { runScan } from '@/server/problem-scan/run';
import { mainAndSecond } from '@/server/problem-scan/score';
import { collectSiteHealth } from '@/server/problem-scan/sitehealth';
import { collectTech, detectTech } from '@/server/problem-scan/tech';
import {
  clampPages,
  collectUnlighthouse,
  parseCiResult,
  type UnlighthouseRunner
} from '@/server/problem-scan/unlighthouse';
import type { ScanInput, Signals } from '@/server/problem-scan/types';

const NOW = new Date('2026-12-25T12:00:00Z');
const fx = (n: string) => readFileSync(`tests/fixtures/problem-scan/${n}`, 'utf8');
const good = fx('good-site.html');
const slow = fx('slow-site.html');
const old = fx('old-builder-site.html');
const wp = fx('wordpress-site.html');
const page = (
  text: string,
  url: string,
  status = 200,
  headers: Record<string, string> = {},
  elapsedMs = 400
): PassivePage => ({
  status,
  text,
  finalUrl: url,
  error: status === 200 ? null : `http_${status}`,
  headers,
  elapsedMs
});
const FULL_HEADERS = {
  'strict-transport-security': 'max-age=1',
  'content-security-policy': "default-src 'self'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer'
};
const fake = (pages: Record<string, PassivePage>) => {
  const calls: string[] = [];
  const f: PassiveFetcher = async (url) => {
    calls.push(url);
    return pages[url] ?? page('', url, 404);
  };
  return { f, calls };
};
const cert =
  (validTo: string, valid = true): CertFetcher =>
  async () => ({ valid, validTo, issuer: 'Test CA', error: null });

describe('PageSpeed with a key, without a key, on 429, and with field data', () => {
  const run = async (body: string, status = 200, key: string | null = 'KEY1234567890') => {
    const calls: string[] = [];
    const r = await collectPageSpeed(
      { website: 'kangaroocontractors.com' },
      async (u) => (calls.push(u), page(body, u, status)),
      key ?? undefined,
      NOW
    );
    return { r, calls };
  };
  it('with a key: one GET, lab and real-user numbers both stored', async () => {
    const { r, calls } = await run(fx('pagespeed-field.json'));
    expect(calls).toHaveLength(1);
    expect(r.status).toBe('ok');
    expect(r.data.performance).toBe(48);
    expect(r.data.lcpS).toBe(5.5);
    expect(r.data.field).toMatchObject({
      scope: 'url',
      category: 'SLOW',
      lcpS: 4.6,
      inpMs: 310,
      cls: 0.12
    });
  });
  it('without a key: skipped, the API is never called', async () => {
    const { r, calls } = await run(fx('pagespeed-field.json'), 200, null);
    expect(calls).toHaveLength(0);
    expect(r.data).toMatchObject({ skipped: true });
    expect(r.note).toMatch(/skipped/);
  });
  it('a 429 or any error is unknown and is not retried', async () => {
    for (const status of [429, 500, 0]) {
      const { r, calls } = await run('', status);
      expect(calls).toHaveLength(1);
      expect(r.status).toBe('unknown');
    }
  });
  it('no field data: field is null; origin data is used when the page has none', () => {
    expect(parsePageSpeed(JSON.parse(fx('pagespeed-no-field.json'))).field).toBeNull();
    expect(parsePageSpeed(JSON.parse(fx('pagespeed-origin-field.json'))).field).toMatchObject({
      scope: 'origin',
      lcpS: 2.1
    });
  });
  it('the card labels lab and real-user numbers, and says "no real-user data" when missing', async () => {
    for (const [file, expected] of [
      ['pagespeed-field.json', /Real visitors \(Chrome data for this page\): SLOW/],
      ['pagespeed-no-field.json', /no real-user data/]
    ] as const) {
      const { r } = await run(fx(file));
      const lines = buildChecks({ pagespeed: r })[0].lines.join('\n');
      expect(lines).toMatch(/Lab \(a test run Google makes/);
      expect(lines).toMatch(expected);
    }
  });
  it('the card says the check was skipped when there is no key', async () => {
    const { r } = await run('', 200, null);
    const c = buildChecks({ pagespeed: r })[0];
    expect(c.status).toBe('skipped');
    expect(c.lines.join(' ')).toMatch(/skipped/);
  });
});

describe('real Kynetic samples', () => {
  it('EFS Flooring & Remodeling (McKinney TX): 28/100 and 7.6 s from the Dec 25 dry run is a Strong P8', async () => {
    const payload = JSON.parse(fx('pagespeed-no-field.json'));
    payload.lighthouseResult.categories.performance.score = 0.28;
    payload.lighthouseResult.audits['largest-contentful-paint'].numericValue = 7600;
    const r = await collectPageSpeed(
      { website: 'https://www.efsflooringandremodeling.com' },
      async (u) => page(JSON.stringify(payload), u),
      'KEY1234567890',
      NOW
    );
    expect(r.data).toMatchObject({ performance: 28, lcpS: 7.6, field: null });
    expect(detect({ pagespeed: r }).P8).toMatchObject({
      found: 'yes',
      strength: 'Strong',
      severity: 3
    });
    expect(r.evidence[0].url).toContain('efsflooringandremodeling.com');
  });
  it('Kangaroo Contractors (McKinney TX): 48/100 and 5.5 s from the saved sample is a Strong P8', async () => {
    const r = await collectPageSpeed(
      { website: 'https://kangaroocontractors.com' },
      async (u) => page(fx('pagespeed-field.json'), u),
      'KEY1234567890',
      NOW
    );
    expect(r.data).toMatchObject({ performance: 48, lcpS: 5.5 });
    expect(detect({ pagespeed: r }).P8).toMatchObject({
      found: 'yes',
      strength: 'Strong',
      severity: 3
    });
  });
});

describe('Unlighthouse whole-site scan', () => {
  const rows = parseCiResult(JSON.parse(fx('unlighthouse-ci-result.json')), 'https://x.test', 10);
  const runner = (n = rows.length): { run: UnlighthouseRunner; calls: number[] } => {
    const calls: number[] = [];
    return {
      calls,
      run: async ({ maxPages }) => (calls.push(maxPages), { ok: true, pages: rows.slice(0, n + 5) })
    };
  };
  it('is off by default: skipped and the runner is never called', async () => {
    const r = runner();
    const out = await collectUnlighthouse(
      { website: 'x.test' },
      { enabled: false, runner: r.run },
      NOW
    );
    expect(r.calls).toHaveLength(0);
    expect(out.data.skipped).toBe(true);
    expect(out.note).toMatch(/PROBLEM_SCAN_UNLIGHTHOUSE_ENABLED/);
  });
  it('skipped cleanly when Chrome or the tool is unavailable (runner fails or throws)', async () => {
    for (const run of [
      (async () => ({
        ok: false,
        reason: 'Chrome or Chromium was not found'
      })) as UnlighthouseRunner,
      (async () => {
        throw new Error('spawn npx ENOENT');
      }) as UnlighthouseRunner
    ]) {
      const out = await collectUnlighthouse(
        { website: 'x.test' },
        { enabled: true, runner: run },
        NOW
      );
      expect(out.status).toBe('unknown');
      expect(out.data.skipped).toBe(true);
      expect(out.note).toMatch(/^skipped:/);
    }
  });
  it('respects the page cap (default 10, hard max 25)', async () => {
    expect(clampPages(undefined)).toBe(10);
    expect(clampPages(0)).toBe(10);
    expect(clampPages(99)).toBe(25);
    const r = runner();
    const out = await collectUnlighthouse(
      { website: 'x.test' },
      { enabled: true, maxPages: 2, runner: r.run },
      NOW
    );
    expect(r.calls).toEqual([2]);
    expect(out.data.pagesScanned).toBe(2);
    expect(out.data.pages).toHaveLength(2);
  });
  it('stores per-page scores, the site average, and evidence with URL and date', async () => {
    const out = await collectUnlighthouse(
      { website: 'x.test' },
      { enabled: true, maxPages: 4, runner: runner().run },
      NOW
    );
    expect(out.status).toBe('ok');
    expect(out.data.pages![0]).toMatchObject({ path: '/', performance: 85 });
    expect(out.data.averagePerformance).toBe(Math.round((85 + 75 + 100 + 100) / 4));
    expect(out.evidence[0]).toMatchObject({ url: 'https://x.test', date: '2026-12-25' });
  });
  it('a low whole-site average feeds P8 as Medium evidence', async () => {
    const low: UnlighthouseRunner = async () => ({
      ok: true,
      pages: [20, 30, 45].map((p, i) => ({
        path: `/p${i}`,
        url: `https://x.test/p${i}`,
        performance: p,
        overall: p
      }))
    });
    const out = await collectUnlighthouse(
      { website: 'x.test' },
      { enabled: true, runner: low },
      NOW
    );
    const f = detect({ unlighthouse: out });
    expect(f.P8).toMatchObject({ found: 'yes', strength: 'Medium', severity: 2 });
    expect(f.P8.reason).toMatch(/whole-site Lighthouse average 32\/100/);
  });
});

describe('site health', () => {
  const site = 'https://kangaroocontractors.com';
  const pages = (over: Record<string, PassivePage> = {}) => ({
    [site]: page(good, `${site}/`, 200, FULL_HEADERS, 500),
    'http://kangaroocontractors.com/': page(good, `${site}/`),
    [`${site}/robots.txt`]: page(
      'User-agent: *\nDisallow:\nSitemap: https://kangaroocontractors.com/sm.xml',
      `${site}/robots.txt`
    ),
    [`${site}/sm.xml`]: page(
      '<?xml version="1.0"?><urlset><url><loc>x</loc></url></urlset>',
      `${site}/sm.xml`
    ),
    ...over
  });
  it('a healthy site: https, valid cert, redirect, all headers, robots and sitemap', async () => {
    const { f } = fake(pages());
    const { result } = await collectSiteHealth({ website: site }, f, cert('2027-06-01'), NOW);
    expect(result.status).toBe('ok');
    expect(result.data).toMatchObject({
      homepage: 'ok',
      https: true,
      certValid: true,
      certExpiringSoon: false,
      httpRedirectsToHttps: true,
      robotsTxt: true,
      sitemap: true,
      slow: false
    });
    expect(result.data.securityHeadersMissing).toEqual([]);
    expect(result.evidence[0]).toMatchObject({ url: site, date: '2026-12-25' });
    expect(detect({ sitehealth: result }).P8.found).toBe('no');
    expect(buildChecks({ sitehealth: result })[0].lines.join(' ')).toMatch(
      /valid until 2027-06-01, issued by Test CA/
    );
  });
  it('reads only plain GETs of the public site: home, http home, robots.txt, sitemap', async () => {
    const { f, calls } = fake(pages());
    await collectSiteHealth({ website: site }, f, cert('2027-06-01'), NOW);
    expect(calls.toSorted()).toEqual(
      ['http://kangaroocontractors.com/', site, `${site}/robots.txt`, `${site}/sm.xml`].toSorted()
    );
  });
  it('reads only the site itself: a sitemap on another host is ignored, and www is kept', async () => {
    const www = 'https://www.example-remodel.test';
    const seen: string[] = [];
    const f: PassiveFetcher = async (u) => {
      seen.push(u);
      if (u.endsWith('/robots.txt'))
        return page('User-agent: *\nSitemap: https://evil.test/sm.xml', u);
      return page(good, u, 200, FULL_HEADERS);
    };
    const hosts: string[] = [];
    const c: CertFetcher = async (h) => (
      hosts.push(h),
      { valid: true, validTo: '2027-06-01', error: null }
    );
    await collectSiteHealth({ website: www }, f, c, NOW);
    expect(hosts).toEqual(['www.example-remodel.test']);
    expect(seen.every((u) => new URL(u).hostname === 'www.example-remodel.test')).toBe(true);
    expect(seen).toContain(`${www}/sitemap.xml`);
  });
  it('flags an expiring certificate, no redirect, missing headers, no robots or sitemap, slow homepage', async () => {
    const { f } = fake({
      [site]: page(slow, `${site}/`, 200, {}, 7200),
      'http://kangaroocontractors.com/': page(slow, 'http://kangaroocontractors.com/')
    });
    const { result } = await collectSiteHealth({ website: site }, f, cert('2026-01-05'), NOW);
    expect(result.data).toMatchObject({
      certExpiringSoon: false,
      httpRedirectsToHttps: false,
      robotsTxt: false,
      sitemap: false,
      slow: true,
      responseS: 7.2
    });
    // Expired on Jan 5 2026 is before the scan date, so it is "expired", not "soon".
    expect(result.data.certDaysLeft).toBeLessThan(0);
    const f8 = detect({ sitehealth: result }).P8;
    expect(f8.found).toBe('yes');
    expect(f8.strength).toBe('Strong');
    expect(f8.reason).toMatch(/certificate expired on 2026-01-05/);
    expect(f8.evidence[0].url).toBe(site);
  });
  it('certificate ending in 10 days is "expiring soon" (Strong, severity 1)', async () => {
    const { f } = fake(pages());
    const { result } = await collectSiteHealth({ website: site }, f, cert('2027-01-04'), NOW);
    expect(result.data.certExpiringSoon).toBe(true);
    expect(detect({ sitehealth: result }).P8).toMatchObject({ severity: 1, strength: 'Strong' });
  });
  it('a broken homepage (404/500) is Strong; a bot challenge is unknown, never "broken"', async () => {
    const broken = await collectSiteHealth(
      { website: site },
      fake({ [site]: page('Not found', `${site}/`, 500) }).f,
      undefined,
      NOW
    );
    expect(broken.result.data.homepage).toBe('broken');
    expect(detect({ sitehealth: broken.result }).P8).toMatchObject({
      found: 'yes',
      severity: 3,
      strength: 'Strong'
    });
    const blocked = await collectSiteHealth(
      { website: site },
      fake({ [site]: page('x', `${site}/`, 403) }).f,
      undefined,
      NOW
    );
    expect(blocked.result.status).toBe('unknown');
    expect(detect({ sitehealth: blocked.result }).P8.found).toBe('unknown');
  });
  it('only Weak findings (headers, robots, sitemap, redirect) never make P8 a primary problem', async () => {
    const { f } = fake({
      [site]: page(good, `${site}/`, 200, {}, 300),
      'http://kangaroocontractors.com/': page(good, 'http://kangaroocontractors.com/')
    });
    const { result } = await collectSiteHealth({ website: site }, f, cert('2027-06-01'), NOW);
    const findings = detect({ sitehealth: result });
    expect(findings.P8).toMatchObject({ found: 'yes', strength: 'Weak' });
    expect(mainAndSecond(findings).main).toBeNull();
  });
  it('no website or an unreachable site is unknown', async () => {
    expect(
      (await collectSiteHealth({ website: '' }, fake({}).f, undefined, NOW)).result.status
    ).toBe('unknown');
    const down: PassiveFetcher = async (u) => ({
      status: 0,
      text: '',
      finalUrl: u,
      error: 'TimeoutError'
    });
    expect((await collectSiteHealth({ website: site }, down, undefined, NOW)).result.status).toBe(
      'unknown'
    );
  });
});

describe('tech detection', () => {
  it('finds WordPress, Elementor, Calendly, Tidio and Google Analytics on the new WordPress fixture', () => {
    const t = detectTech(wp, {});
    expect(t.builder).toBe('WordPress');
    expect(t.technologies.map((x) => x.name)).toEqual(
      expect.arrayContaining(['WordPress', 'Elementor'])
    );
    expect(t.booking).toEqual(['Calendly']);
    expect(t.chat).toEqual(['Tidio']);
    expect(t.analytics).toEqual(['Google Analytics']);
    expect(t.oldSigns).toEqual([]);
    expect(t.copyrightYear).toBe(2026);
  });
  it('finds the booking and chat tools on the existing good-site fixture and nothing old', () => {
    const t = detectTech(good, {});
    expect(t.booking).toEqual(['Calendly']);
    expect(t.chat).toEqual(['Tidio']);
    expect(t.oldSigns).toEqual([]);
  });
  it('the slow-site fixture has no tools and no builder', () => {
    const t = detectTech(slow, {});
    expect(t.chat).toEqual([]);
    expect(t.builder).toBeNull();
  });
  it('detects an abandoned builder from FrontPage, Flash, Dreamweaver and spacer GIFs', () => {
    const t = detectTech(old, {});
    expect(t.oldSigns).toEqual(
      expect.arrayContaining([
        'Microsoft FrontPage',
        'Adobe Flash',
        'Dreamweaver template',
        'Table layout and spacer GIFs'
      ])
    );
    expect(t.copyrightYear).toBe(2011);
  });
  it('uses response headers (Wix, Next.js) as well as HTML', () => {
    expect(detectTech('<html></html>', { 'x-wix-request-id': 'abc' }).builder).toBe('Wix');
    expect(detectTech('<html></html>', { 'x-powered-by': 'Next.js' }).technologies[0].name).toBe(
      'Next.js'
    );
  });
  it('recognises Wix, Squarespace, GoDaddy and Webflow from their asset hosts', () => {
    expect(detectTech('<img src="https://static.wixstatic.com/a.jpg">').builder).toBe('Wix');
    expect(detectTech('<link href="https://static1.squarespace.com/x.css">').builder).toBe(
      'Squarespace'
    );
    expect(detectTech('<img src="https://img1.wsimg.com/x.png">').builder).toBe(
      'GoDaddy Website Builder'
    );
    expect(detectTech('<div data-wf-site="1"></div>').builder).toBe('Webflow');
  });
  it('an abandoned build is Medium evidence for P8; a stale copyright year alone is Weak', () => {
    const t = collectTech({ website: 'https://x.test' }, page(old, 'https://x.test/'), NOW);
    expect(detect({ tech: t }).P8).toMatchObject({ found: 'yes', strength: 'Medium', severity: 2 });
    const stale = collectTech(
      { website: 'https://x.test' },
      page(wp.replace('2020 - 2026', '2015'), 'https://x.test/'),
      NOW
    );
    expect(detect({ tech: stale }).P8).toMatchObject({ strength: 'Weak', severity: 1 });
    expect(
      detect({ tech: collectTech({ website: 'x.test' }, page(wp, 'https://x.test/'), NOW) }).P8
        .found
    ).toBe('no');
  });
  it('an unreadable homepage gives unknown, not "no tech"', () => {
    expect(collectTech({ website: 'x.test' }, null, NOW).status).toBe('unknown');
    expect(collectTech({ website: 'x.test' }, page('', 'https://x.test/', 500), NOW).status).toBe(
      'unknown'
    );
  });
});

describe('the whole scan with the new checks', () => {
  const input: ScanInput = {
    name: 'Kangaroo Contractors',
    website: 'https://kangaroocontractors.com',
    metro: 'dfw',
    city: 'McKinney',
    state: 'TX',
    category: 'Remodeler',
    rating: 4.8,
    reviewCount: 90,
    phoneLineType: 'mobile'
  };
  const site = 'https://kangaroocontractors.com';
  const fetcher: PassiveFetcher = async (url) => {
    if (url.includes('googleapis.com/pagespeedonline'))
      return page(fx('pagespeed-field.json'), url);
    if (url.endsWith('/robots.txt')) return page('x', url, 404);
    if (url.endsWith('/sitemap.xml')) return page('x', url, 404);
    return page(old, url.startsWith('http://') ? url : `${site}/`, 200, {}, 600);
  };
  it('adds the new findings and evidence to the card and keeps PageSpeed 48/100, 5.5 s', async () => {
    const out = await runScan('k1', input, {
      fetcher,
      certFetcher: cert('2027-06-01'),
      pageSpeedKey: 'KEY1234567890',
      search: false,
      now: NOW
    });
    expect(out.card.facts).toMatchObject({ pagespeedMobile: 48, lcpSeconds: 5.5 });
    expect(out.card.facts.pagespeedField).toMatchObject({ category: 'SLOW' });
    expect(out.card.primary).not.toBeNull();
    expect(out.findings.P8.reason).toMatch(/mobile PageSpeed 48\/100/);
    expect(out.findings.P8.reason).toMatch(/abandoned technology \(.*Adobe Flash/);
    const keys = out.card.checks!.map((c) => c.key);
    expect(keys).toEqual(['pagespeed', 'unlighthouse', 'sitehealth', 'tech']);
    const un = out.card.checks!.find((c) => c.key === 'unlighthouse')!;
    expect(un.status).toBe('skipped');
    for (const c of out.card.checks!.filter((x) => x.status === 'ok'))
      for (const e of c.evidence) {
        expect(e.url).toMatch(/^https?:\/\//);
        expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    const signals: Signals = out.signals;
    expect(signals.sitehealth?.status).toBe('ok');
    expect(signals.tech?.data).toMatchObject({ oldSigns: expect.arrayContaining(['Adobe Flash']) });
  });
  it('runs to the end without a key, with Unlighthouse off, and says PageSpeed was skipped', async () => {
    const out = await runScan('k2', input, { fetcher, search: false, now: NOW });
    const ps = out.card.checks!.find((c) => c.key === 'pagespeed')!;
    expect(ps.status).toBe('skipped');
    expect(ps.lines.join(' ')).toMatch(/skipped/);
    expect(out.signals.unlighthouse?.data).toMatchObject({ skipped: true });
  });
  it('FL, OK and AM-1 Roofing are refused before any read, new checks included', async () => {
    const urls: string[] = [];
    const f: PassiveFetcher = async (u) => (urls.push(u), page(good, u));
    for (const bad of [{ state: 'FL' }, { state: 'OK' }, { name: 'AM-1 Roofing' }])
      await expect(
        runScan('k3', { ...input, ...bad }, { fetcher: f, certFetcher: cert('2027-01-01') })
      ).rejects.toThrow();
    expect(urls).toEqual([]);
  });
});
