import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { collectAds } from '@/server/problem-scan/ads';
import { detect } from '@/server/problem-scan/detector';
import { collectJobs, parseSearchResults } from '@/server/problem-scan/jobs';
import { inputsFromCsv, parseAddress } from '@/server/problem-scan/leads';
import { collectPageSpeed, parsePageSpeed } from '@/server/problem-scan/pagespeed';
import { isChallenge, type PassiveFetcher, type PassivePage } from '@/server/problem-scan/passive';
import { analyzeReviews, collectReviews, pickCompetitors } from '@/server/problem-scan/reviews';
import { collectSearch, parseDomains } from '@/server/problem-scan/search';
import { analyzeHtml, bookingPath, collectSite } from '@/server/problem-scan/site';
import { collectSize } from '@/server/problem-scan/size';
import type { ScanInput } from '@/server/problem-scan/types';

const NOW = new Date('2026-12-25T12:00:00Z');
const slow = readFileSync('tests/fixtures/problem-scan/slow-site.html', 'utf8');
const good = readFileSync('tests/fixtures/problem-scan/good-site.html', 'utf8');
const page = (text: string, url = 'https://x.test/', status = 200): PassivePage => ({
  status,
  text,
  finalUrl: url,
  error: status === 200 ? null : `http_${status}`
});
const fake = (pages: Record<string, PassivePage>): { f: PassiveFetcher; calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    f: async (url) => {
      calls.push(url);
      return pages[new URL(url).toString()] ?? page('', url, 404);
    }
  };
};
const pad = (html: string) => html + `<!-- ${'x'.repeat(400)} -->`;

describe('site read', () => {
  it('finds the form type, no instant option, no viewport, copyright range', () => {
    const d = analyzeHtml(slow, 'https://lonestar.test/');
    expect(d.forms.map((f) => f.type).toSorted()).toEqual(['contact', 'search']);
    expect(d.hasContactOrEstimateForm).toBe(true);
    expect(d.chatWidgets).toEqual([]);
    expect(d.viewport).toBe(false);
    expect(d.estimateCta).toBe(false);
    expect(d.yearSignals).toMatchObject({
      foundedYear: 2003,
      copyrightFirstYear: 2012,
      yearsClaimed: 20
    });
    expect(d.telLinks).toHaveLength(1);
    expect(d.contactLinks).toEqual(['https://lonestar.test/contact']);
  });
  it('finds a chat widget only from a real script, a booking tool, schema and the estimate path', () => {
    const d = analyzeHtml(good, 'https://northstar.test/');
    expect(d.chatWidgets).toEqual(['tidio']);
    expect(d.bookingTools).toEqual(['calendly']);
    expect(d.estimateCta).toBe(true);
    expect(d.textUs).toBe(true);
    expect(d.referral).toBe(true);
    expect(d.afterHoursWording).toBe(true);
    expect(d.viewport).toBe(true);
    expect(d.jsonLd.foundingDate).toBe('2005-03-01');
    expect(analyzeHtml('<p>Live chat with us</p>', 'https://a.test').chatWidgets).toEqual([]);
    expect(analyzeHtml('<p>Live chat with us</p>', 'https://a.test').chatKeywordWithoutWidget).toBe(
      true
    );
  });
  it('collectSite reads the homepage and one same-domain contact page, GET only, and stores evidence', async () => {
    const { f, calls } = fake({
      'https://lonestar.test/': page(pad(slow), 'https://lonestar.test/'),
      'https://lonestar.test/contact': page(
        pad('<form><input name=a><input name=b></form>'),
        'https://lonestar.test/contact'
      )
    });
    const r = await collectSite({ website: 'lonestar.test' }, f, NOW);
    expect(r.status).toBe('ok');
    expect(calls.map((c) => new URL(c).toString())).toEqual([
      'https://lonestar.test/',
      'https://lonestar.test/contact'
    ]);
    expect(r.evidence.map((e) => e.url)).toEqual([
      'https://lonestar.test/',
      'https://lonestar.test/contact'
    ]);
    expect(r.evidence.every((e) => e.date === '2026-12-25')).toBe(true);
  });
  it('a bot challenge is unknown, never "no form"', async () => {
    const { f } = fake({
      'https://lonestar.test/': page('<html>Just a moment...</html>'.padEnd(500, ' '))
    });
    const r = await collectSite({ website: 'https://lonestar.test' }, f, NOW);
    expect(r.status).toBe('unknown');
    expect(detect({ site: r }).P7.found).toBe('unknown');
    expect(isChallenge(page('', 'u', 403))).toBe(true);
  });
  it('booking path: none, contact form only, or an estimate or booking path', async () => {
    const mk = async (html: string) =>
      bookingPath(
        await collectSite(
          { website: 'https://a.test' },
          fake({ 'https://a.test/': page(pad(html), 'https://a.test/') }).f,
          NOW
        )
      );
    expect((await mk('<p>Call us</p>')).data.path).toBe('none');
    expect((await mk(slow)).data.path).toBe('contact_form_only');
    expect((await mk(good)).data.path).toBe('estimate_or_booking');
  });
});

describe('PageSpeed', () => {
  it('is skipped without a key and the keyless API is never called', async () => {
    const { f, calls } = fake({});
    const r = await collectPageSpeed({ website: 'https://a.test' }, f, undefined, NOW);
    expect(r.status).toBe('unknown');
    expect(r.data.skipped).toBe(true);
    expect(calls).toEqual([]);
  });
  it('uses one GET with strategy=mobile and parses the score', async () => {
    const payload = {
      lighthouseResult: {
        categories: { performance: { score: 0.28 } },
        audits: {
          'largest-contentful-paint': { numericValue: 7600 },
          'cumulative-layout-shift': { numericValue: 0.31 },
          'total-blocking-time': { numericValue: 910 }
        },
        fetchTime: '2026-12-25T10:00:00Z'
      }
    };
    expect(parsePageSpeed(payload)).toMatchObject({
      performance: 28,
      lcpS: 7.6,
      cls: 0.31,
      tbtMs: 910
    });
    const calls: string[] = [];
    const r = await collectPageSpeed(
      { website: 'a.test' },
      async (u) => {
        calls.push(u);
        return page(JSON.stringify(payload), u);
      },
      'KEY1234567890',
      NOW
    );
    expect(r.status).toBe('ok');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('strategy=mobile');
    expect(r.evidence[0].url).toContain('pagespeed.web.dev');
  });
  it('a 429 is unknown, not retried', async () => {
    let n = 0;
    const r = await collectPageSpeed(
      { website: 'a.test' },
      async (u) => (n++, page('', u, 429)),
      'KEY1234567890',
      NOW
    );
    expect(r.status).toBe('unknown');
    expect(n).toBe(1);
  });
});

describe('reviews and competitors', () => {
  const rows = [
    { date: '2026-12-01', rating: 5, text: 'Great work', ownerReply: true },
    {
      date: '2026-11-01',
      rating: 2,
      text: 'They never called back and I had to chase them for the quote',
      ownerReply: false
    },
    { date: '2026-10-01', rating: 5, text: 'Took days to get back to us', ownerReply: false },
    { date: '2026-09-01', rating: 1, text: 'No show for our appointment', ownerReply: false },
    { date: '2025-01-01', rating: 5, text: 'ok', ownerReply: false }
  ];
  it('computes newest date, pace, owner reply share, unanswered low reviews and complaint phrases', () => {
    const r = analyzeReviews(rows, NOW);
    expect(r.newestReviewDate).toBe('2026-12-01');
    expect(r.daysSinceNewest).toBe(24);
    expect(r.reviewsLast12m).toBe(4);
    expect(r.ownerReplyShare).toBe(0.25);
    expect(r.lowReviews).toBe(2);
    expect(r.unansweredLow).toBe(2);
    expect(r.complaints?.P2?.count).toBe(1);
    expect(r.complaints?.P3?.count).toBe(1);
    expect(r.complaints?.P1?.count).toBe(1);
    expect(r.complaints?.P12?.count).toBe(1);
  });
  it('compares to 3 to 5 same-metro competitors by review count', () => {
    const pool = [
      { name: 'Me', reviewCount: 40 },
      { name: 'A', reviewCount: 300 },
      { name: 'B', reviewCount: 200 },
      { name: 'C', reviewCount: 250 },
      { name: 'D', reviewCount: 10 },
      { name: 'E', reviewCount: 120 },
      { name: 'F', reviewCount: 900 }
    ];
    const comps = pickCompetitors({ name: 'Me', reviewCount: 40 }, pool);
    expect(comps).toHaveLength(5);
    expect(comps.map((c) => c.name)).not.toContain('Me');
    const r = collectReviews({ name: 'Me', reviewCount: 40, rating: 4.7 }, comps.slice(0, 3), NOW);
    expect(r.data.competitorMedianReviews).toBeDefined();
    expect(r.data.ratioToMedian).toBeLessThan(0.5);
    expect(detect({ reviews: r }).P5).toMatchObject({ found: 'yes', strength: 'Strong' });
    expect(r.evidence[0].url).toContain('google.com/maps');
  });
  it('without supplied review rows, text-based signals stay unknown', () => {
    const r = collectReviews({ name: 'Me', reviewCount: 40, rating: 4.7 }, [], NOW);
    expect(r.note).toMatch(/not supplied/);
    const f = detect({ reviews: r });
    expect(f.P3.found).toBe('unknown');
    expect(f.P6.found).toBe('unknown');
  });
});

describe('Meta Ad Library collector (stub, Treg not available)', () => {
  it('opens no connection and is unknown without hand-checked numbers', () => {
    const r = collectAds({ name: 'X', ads: undefined }, NOW);
    expect(r.status).toBe('unknown');
    expect(r.note).toMatch(/stubbed/);
  });
  it('keeps numbers checked by hand with a link to the public Ad Library page', () => {
    const r = collectAds(
      {
        name: 'X Remodel',
        ads: {
          selfActiveAds: 0,
          competitors: [{ name: 'Y', activeAds: 3, longestRunningDays: 400 }]
        }
      },
      NOW
    );
    expect(r.status).toBe('ok');
    expect(r.evidence[0].url).toContain('facebook.com/ads/library');
  });
});

describe('jobs, search and size', () => {
  it('finds an office role on the own careers page (Medium source)', async () => {
    const { f } = fake({
      'https://a.test/careers': page(
        pad('<h1>Careers</h1><p>Now hiring: Office Manager</p>'),
        'https://a.test/careers'
      )
    });
    const r = await collectJobs({ name: 'A Co', website: 'https://a.test' }, f, {
      search: false,
      now: NOW
    });
    expect(r.status).toBe('ok');
    expect(r.data.postings[0]).toMatchObject({
      source: 'own careers page',
      roles: ['office manager']
    });
  });
  it('a challenged search page is unknown, not "no jobs"', async () => {
    const { f } = fake({});
    const r = await collectJobs({ name: 'A Co', website: 'https://a.test', city: 'Plano' }, f, {
      now: NOW
    });
    expect(r.status).toBe('unknown');
  });
  it('parses public search results for a role plus the business name', () => {
    const html = `<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fjobs.test%2F1">A Co is hiring a Receptionist</a><a class="result__snippet">A Co Plano</a>`;
    expect(parseSearchResults(html, 'A Co')[0]).toMatchObject({
      url: 'https://jobs.test/1',
      roles: ['receptionist']
    });
  });
  it('search rank: position in the first 10 public results, unknown when blocked', async () => {
    const html = ['a.test', 'b.test', 'mine.test']
      .map(
        (d) => `<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2F${d}%2F">${d}</a>`
      )
      .join('');
    expect(parseDomains(html)).toEqual(['a.test', 'b.test', 'mine.test']);
    const ok = await collectSearch(
      { website: 'https://www.mine.test', city: 'Plano', category: 'Kitchen' },
      async (u) => page(html, u),
      NOW
    );
    expect(ok.data).toMatchObject({ position: 3, query: 'kitchen remodeler Plano' });
    const blocked = await collectSearch(
      { website: 'https://mine.test', city: 'Plano' },
      async (u) => page('', u, 202),
      NOW
    );
    expect(blocked.status).toBe('unknown');
  });
  it('size signals come from the row and the site, with a source each', async () => {
    const input: ScanInput = {
      name: 'A',
      website: 'https://a.test',
      metro: 'dfw',
      rating: 4.8,
      reviewCount: 120,
      phoneLineType: 'mobile',
      linkedinStaff: 8
    };
    const site = await collectSite(
      { website: 'https://a.test' },
      fake({ 'https://a.test/': page(pad(good), 'https://a.test/') }).f,
      NOW
    );
    const r = collectSize(input, site, NOW);
    expect(r.data.signals).toMatchObject({
      review_count: 120,
      linkedin_staff: 8,
      years_in_business: 21
    });
    expect(r.data.sources.years_in_business).toBe('site schema foundingDate');
    expect(r.data.missing).toEqual(expect.arrayContaining(['active_meta_ads', 'permits']));
  });
});

describe('lead rows', () => {
  it('maps CSV columns by alias and reads city and state from the address', () => {
    const rows = inputsFromCsv(
      'business_name,site,address,reviews,stars,final_line_type\n"Acme, Inc",acme.test,"1 Main St, Farmers Branch, TX 75234",88,4.9,mobile\n',
      'dfw'
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'Acme, Inc',
      website: 'acme.test',
      metro: 'dfw',
      city: 'Farmers Branch',
      state: 'TX',
      reviewCount: 88,
      rating: 4.9,
      phoneLineType: 'mobile'
    });
    expect(parseAddress('nowhere')).toEqual({ city: '', state: '' });
  });
});
