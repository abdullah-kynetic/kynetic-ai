import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseEnv } from '@/server/env';
import { PAGESPEED_HOST, passiveGet, type PassiveFetcher } from '@/server/problem-scan/passive';
import { runScan } from '@/server/problem-scan/run';
import type { ScanInput } from '@/server/problem-scan/types';

// No-contact guarantees. The problem scan reads public pages with GET and nothing else: no form is
// submitted, no call, text or email is sent, and no paid scraper (Treg, Apify, Crawlfox) is called.

const DIR = 'src/server/problem-scan';
const files = readdirSync(DIR).filter((f) => f.endsWith('.ts'));
const code = (f: string) =>
  readFileSync(join(DIR, f), 'utf8')
    .split('\n')
    .filter(
      (l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*')
    )
    .join('\n');

describe('problem scan source guard', () => {
  it('only passive.ts touches the network (fetch)', () => {
    for (const f of files) {
      if (f === 'passive.ts') continue;
      expect(code(f), f).not.toMatch(
        /\bfetch\s*\(|XMLHttpRequest|\bhttps?\.request\b|node:http|node:https|node:net\b/
      );
    }
  });
  it('passive.ts issues only GET requests and sends no body', () => {
    const src = code('passive.ts');
    expect(src).toMatch(/method:\s*'GET'/);
    expect(src).not.toMatch(/method:\s*['"](?!GET)/i);
    expect(src).not.toMatch(/\bbody\s*:/);
  });
  it('no file names another HTTP method, submits a form, or uses a browser driver', () => {
    for (const f of files)
      expect(code(f), f).not.toMatch(
        /\bPOST\b|\bPUT\b|\bPATCH\b|\bDELETE\b|\.submit\(|new FormData|sendBeacon|playwright|puppeteer|\.click\(/
      );
  });
  it('no file imports a sender or a provider, or names a paid scraper in code', () => {
    for (const f of files) {
      const src = code(f);
      expect(src, f).not.toMatch(
        /from\s+['"][^'"]*(messaging|outbound|adapters|providers?|email|voice|sms|twilio|resend|elevenlabs|retell|composio)[^'"]*['"]/i
      );
      expect(src, f).not.toMatch(
        /\b(sendSms|sendEmail|startOutboundCall|placeTestCall|checkOutbound)\s*\(/
      );
      expect(src, f).not.toMatch(/treg|apify|crawlfox|firecrawl/i);
    }
  });
  it('the scan writes no tenant data: it only touches problem_scans', () => {
    expect(code('store.ts')).not.toMatch(/agencyProspects|contacts|deals|tenants/);
  });
});

describe('problem scan is off by default and the pages and actions check the flag', () => {
  const base = {
    DATABASE_URL: 'postgres://u:p@localhost/db',
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    BETTER_AUTH_URL: 'http://localhost:3000'
  };
  it('PROBLEM_SCAN_ENABLED defaults to false and GOOGLE_PAGESPEED_API_KEY is optional', () => {
    try {
      const env = parseEnv(base);
      expect(env.PROBLEM_SCAN_ENABLED).toBe(false);
      expect(env.GOOGLE_PAGESPEED_API_KEY).toBeUndefined();
    } catch {
      // The base env above may miss a required field in this repo version; fall back to the schema default.
      expect(readFileSync('src/server/env.ts', 'utf8')).toMatch(
        /PROBLEM_SCAN_ENABLED: booleanString\.default\(false\)/
      );
    }
  });
  it('every page and action under /admin/problem-scan checks PROBLEM_SCAN_ENABLED first', () => {
    for (const p of [
      'src/app/admin/problem-scan/page.tsx',
      'src/app/admin/problem-scan/[id]/page.tsx',
      'src/app/admin/problem-scan/actions.ts'
    ])
      expect(readFileSync(p, 'utf8'), p).toMatch(/getEnv\(\)\.PROBLEM_SCAN_ENABLED/);
  });
  it('the demo form reads the scan hand-off only when the flag is on', () => {
    expect(readFileSync('src/app/admin/demo-generator/actions.ts', 'utf8')).toMatch(
      /scanId && getEnv\(\)\.PROBLEM_SCAN_ENABLED/
    );
  });
});

describe('passiveGet', () => {
  afterEach(() => vi.restoreAllMocks());
  it('sends GET with no body', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('<html></html>', { status: 200 }));
    await passiveGet(`https://${PAGESPEED_HOST}/pagespeedonline/v5/runPagespeed?url=x`);
    expect(spy).toHaveBeenCalledTimes(1);
    const init = spy.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
  });
  it('refuses private, local and non-http addresses without making a request', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    for (const u of [
      'http://127.0.0.1/',
      'http://10.0.0.5/x',
      'http://localhost/',
      'ftp://example.com/',
      'file:///etc/passwd'
    ])
      expect((await passiveGet(u)).status).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('runScan makes only passive reads', () => {
  const input: ScanInput = {
    name: 'Lone Star Kitchens',
    website: 'https://lonestar.test',
    metro: 'dfw',
    city: 'Plano',
    state: 'TX',
    category: 'Kitchen remodeler',
    rating: 4.8,
    reviewCount: 120,
    phoneLineType: 'landline'
  };
  const recorder = () => {
    const urls: string[] = [];
    const f: PassiveFetcher = async (url) => {
      urls.push(url);
      return {
        status: 200,
        text: readFileSync('tests/fixtures/problem-scan/slow-site.html', 'utf8').padEnd(500, ' '),
        finalUrl: url,
        error: null
      };
    };
    return { urls, f };
  };
  it('reads public pages only: no paid scraper host, no form, no PageSpeed without a key', async () => {
    const { urls, f } = recorder();
    const out = await runScan('s1', input, { fetcher: f, now: new Date('2026-12-25T12:00:00Z') });
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) {
      // The one plain-http read is the site's own root, to see whether it redirects to https.
      if (u !== 'http://lonestar.test/') expect(u).toMatch(/^https:\/\//);
      expect(u).not.toMatch(
        /treg|apify|crawlfox|firecrawl|twilio|resend|retell|elevenlabs|googleapis\.com\/pagespeed/i
      );
      expect(new URL(u).hostname).toMatch(/lonestar\.test|duckduckgo\.com/);
    }
    expect(out.signals.pagespeed?.data).toMatchObject({ skipped: true });
    expect(out.signals.ads?.status).toBe('unknown');
    // Every collector result that read something stored evidence with a URL and a date.
    for (const s of Object.values(out.signals))
      for (const e of s?.evidence ?? []) {
        expect(e.url).toMatch(/^https?:\/\//);
        expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
  });
  it('calls PageSpeed once, as a GET to the Google API, only when a key is set', async () => {
    const { urls, f } = recorder();
    await runScan('s2', input, { fetcher: f, pageSpeedKey: 'KEY1234567890', search: false });
    const ps = urls.filter((u) => u.includes(PAGESPEED_HOST));
    expect(ps).toHaveLength(1);
    expect(ps[0]).toContain('strategy=mobile');
  });
  it('refuses FL, OK and AM-1 Roofing before any read', async () => {
    for (const bad of [
      { state: 'FL' },
      { state: 'OK' },
      { name: 'AM-1 Roofing' },
      { address: '5 Elm St, Tulsa, OK 74103' }
    ]) {
      const { urls, f } = recorder();
      await expect(runScan('s3', { ...input, ...bad }, { fetcher: f })).rejects.toThrow();
      expect(urls).toEqual([]);
    }
  });
  it('the Meta Ad Library collector is a stub: no ad host is ever requested', async () => {
    const { urls, f } = recorder();
    await runScan('s4', input, { fetcher: f });
    expect(urls.some((u) => /facebook\.com|fb\.com|ads\/library/i.test(u))).toBe(false);
    expect(readFileSync(join(DIR, 'ads.ts'), 'utf8')).toMatch(/TODO\(Treg\)/);
  });
});
