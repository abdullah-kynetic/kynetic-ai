import { describe, expect, it } from 'vitest';
import { detect } from '@/server/problem-scan/detector';
import type { Evidence, Signals } from '@/server/problem-scan/types';

const E: Evidence[] = [{ url: 'https://example.test/x', date: '2026-12-25', note: 'seen' }];
const base = { checkedAt: '2026-12-25', evidence: E, note: '' };
const site = (over: Record<string, unknown> = {}): Signals['site'] => ({
  collector: 'site',
  status: 'ok',
  ...base,
  data: {
    forms: [],
    hasContactOrEstimateForm: false,
    chatWidgets: [],
    bookingTools: [],
    textUs: false,
    afterHoursWording: false,
    referral: false,
    newsletter: false,
    viewport: true,
    gallery: true,
    ...over
  }
});
const reviews = (over: Record<string, unknown> = {}): Signals['reviews'] => ({
  collector: 'reviews',
  status: 'ok',
  ...base,
  data: { reviewCount: 100, competitors: [], competitorCount: 0, reviewsSupplied: 0, ...over }
});

describe('problem detector (section 2 rules)', () => {
  it('returns unknown, never no, when nothing was collected', () => {
    const f = detect({});
    for (const id of Object.keys(f) as (keyof typeof f)[]) {
      expect(f[id].found).toBe('unknown');
      expect(f[id].severity).toBe(0);
    }
  });

  it('an unreadable site gives unknown for the site-based rules, not no', () => {
    const f = detect({ site: { collector: 'site', status: 'unknown', ...base, data: {} } });
    expect(f.P7.found).toBe('unknown');
    expect(f.P11.found).toBe('unknown');
  });

  it('P1: review complaints are Medium; a bare form with no instant option is only Weak', () => {
    const med = detect({
      reviews: reviews({ complaints: { P1: { count: 2, examples: [] } } })
    });
    expect(med.P1).toMatchObject({ found: 'yes', severity: 3, strength: 'Medium' });
    const weak = detect({
      site: site({ hasContactOrEstimateForm: true, forms: [{ type: 'contact' }] })
    });
    expect(weak.P1).toMatchObject({ found: 'yes', severity: 1, strength: 'Weak' });
    const mailto = detect({
      site: site({ hasContactOrEstimateForm: true, forms: [{ type: 'mailto' }] })
    });
    expect(mailto.P1).toMatchObject({ severity: 2, strength: 'Weak' });
    const instant = detect({
      site: site({
        hasContactOrEstimateForm: true,
        forms: [{ type: 'contact' }],
        chatWidgets: ['tidio']
      })
    });
    expect(instant.P1.found).toBe('no');
  });

  it('P2: complaint text is Medium; landline with no text option is Weak', () => {
    expect(
      detect({ reviews: reviews({ complaints: { P2: { count: 1, examples: [] } } }) }).P2
    ).toMatchObject({ severity: 2, strength: 'Medium' });
    const f = detect({ site: site() }, { phoneLineType: 'landline' });
    expect(f.P2).toMatchObject({ found: 'yes', severity: 1, strength: 'Weak' });
    expect(f.P2.reason).toContain('landline');
  });

  it('P3 and P12 read review text; P12 is Weak', () => {
    const f = detect({
      reviews: reviews({
        complaints: { P3: { count: 3, examples: [] }, P12: { count: 2, examples: [] } }
      })
    });
    expect(f.P3).toMatchObject({ severity: 3, strength: 'Medium' });
    expect(f.P12).toMatchObject({ severity: 3, strength: 'Weak' });
  });

  it('P4: needs years in business and no referral or newsletter; registration year is Medium', () => {
    const sz = (src: string, years: number): Signals['size'] => ({
      collector: 'size',
      status: 'ok',
      ...base,
      data: {
        signals: { years_in_business: years },
        sources: { years_in_business: src },
        missing: []
      }
    });
    expect(
      detect({ site: site(), size: sz('state registration year (lead row)', 20) }).P4
    ).toMatchObject({
      severity: 2,
      strength: 'Medium'
    });
    expect(detect({ site: site(), size: sz("site 'since' year", 10) }).P4).toMatchObject({
      severity: 1,
      strength: 'Weak'
    });
    expect(detect({ site: site({ referral: true }), size: sz('x', 30) }).P4.found).toBe('no');
  });

  it('P5: review count vs competitor median is Strong; stale newest review is Strong', () => {
    const f = detect({
      reviews: reviews({
        reviewCount: 40,
        competitorMedianReviews: 200,
        ratioToMedian: 0.2,
        daysSinceNewest: 400,
        newestReviewDate: '2025-11-20'
      })
    });
    expect(f.P5).toMatchObject({ found: 'yes', severity: 3, strength: 'Strong' });
    expect(detect({ reviews: reviews({ ratioToMedian: 0.9 }) }).P5.found).toBe('no');
    expect(detect({ reviews: reviews({ reviewCount: 18 }) }).P5).toMatchObject({
      severity: 1,
      strength: 'Medium'
    });
  });

  it('P6: owner reply share needs 5 recent reviews; an unanswered low review counts', () => {
    expect(
      detect({ reviews: reviews({ ownerReplyShare: 0.1, recentSampleSize: 20 }) }).P6
    ).toMatchObject({ severity: 3, strength: 'Strong' });
    expect(
      detect({ reviews: reviews({ ownerReplyShare: 0.1, recentSampleSize: 3 }) }).P6.found
    ).toBe('unknown');
    expect(detect({ reviews: reviews({ unansweredLow: 2 }) }).P6).toMatchObject({
      severity: 2,
      strength: 'Strong'
    });
  });

  it('P7: no path is Strong severity 3; a contact form alone is severity 1; an estimate path is no', () => {
    const b = (path: string): Signals['booking'] => ({
      collector: 'booking',
      status: 'ok',
      ...base,
      data: { path, signals: [], plainContactForm: false, textOption: false, chat: [] }
    });
    expect(detect({ booking: b('none') }).P7).toMatchObject({ severity: 3, strength: 'Strong' });
    expect(detect({ booking: b('contact_form_only') }).P7).toMatchObject({ severity: 1 });
    expect(detect({ booking: b('estimate_or_booking') }).P7.found).toBe('no');
  });

  it('P8: PageSpeed bands plus LCP and layout shift; no viewport is Strong severity 3', () => {
    const ps = (performance: number, lcpS: number, cls: number): Signals['pagespeed'] => ({
      collector: 'pagespeed',
      status: 'ok',
      ...base,
      data: { performance, lcpS, cls, tbtMs: 100 }
    });
    expect(detect({ pagespeed: ps(28, 7.6, 0.31) }).P8).toMatchObject({
      severity: 3,
      strength: 'Strong'
    });
    expect(detect({ pagespeed: ps(48, 5.5, 0.1) }).P8).toMatchObject({ severity: 3 });
    expect(detect({ pagespeed: ps(60, 2, 0.1) }).P8).toMatchObject({ severity: 1 });
    expect(detect({ pagespeed: ps(90, 2, 0.1) }).P8.found).toBe('no');
    expect(detect({ site: site({ viewport: false }) }).P8).toMatchObject({
      severity: 3,
      strength: 'Strong'
    });
    expect(detect({ site: site({ gallery: false }) }).P8).toMatchObject({
      severity: 1,
      strength: 'Weak'
    });
  });

  it('P9: only from Ad Library numbers entered by hand; unknown otherwise', () => {
    expect(detect({}).P9.found).toBe('unknown');
    const ads = (self: number, comps: object[]): Signals['ads'] => ({
      collector: 'ads',
      status: 'ok',
      ...base,
      data: { self: { activeAds: self }, competitors: comps, competitorsChecked: comps.length }
    });
    const two = [
      { name: 'A', activeAds: 4, longestRunningDays: 300 },
      { name: 'B', activeAds: 2, longestRunningDays: 200 }
    ];
    expect(detect({ ads: ads(0, two) }).P9).toMatchObject({ severity: 3, strength: 'Strong' });
    expect(detect({ ads: ads(0, [two[0]]) }).P9.severity).toBe(2);
    expect(detect({ ads: ads(3, two) }).P9.found).toBe('no');
  });

  it('P10: profile gaps, Medium, only when fields were supplied', () => {
    const g = (data: object): Signals['gbp'] => ({ collector: 'gbp', status: 'ok', ...base, data });
    expect(detect({ gbp: g({ photos: 4, postsLast90d: 0 }) }).P10).toMatchObject({
      severity: 3,
      strength: 'Medium'
    });
    expect(detect({ gbp: g({ photos: 40, postsLast90d: 5 }) }).P10.found).toBe('no');
    expect(detect({}).P10.found).toBe('unknown');
  });

  it('P11 is Weak: no referral wording on the site', () => {
    expect(detect({ site: site() }).P11).toMatchObject({ severity: 1, strength: 'Weak' });
    expect(detect({ site: site({ referral: true }) }).P11.found).toBe('no');
  });

  it('P13: not in the first 10 results is Medium severity 3', () => {
    const s = (position: number | null): Signals['search'] => ({
      collector: 'search',
      status: 'ok',
      ...base,
      data: {
        query: 'kitchen remodeler plano',
        position,
        resultsSeen: 10,
        inTop10: position !== null
      }
    });
    expect(detect({ search: s(null) }).P13).toMatchObject({ severity: 3, strength: 'Medium' });
    expect(detect({ search: s(8) }).P13.severity).toBe(1);
    expect(detect({ search: s(2) }).P13.found).toBe('no');
  });

  it('P14: own careers page is Medium, a search hit is Weak', () => {
    const j = (source: string): Signals['jobs'] => ({
      collector: 'jobs',
      status: 'ok',
      ...base,
      data: {
        postings: [{ source, url: 'https://x.test/j', roles: ['receptionist'] }],
        searched: true
      }
    });
    expect(detect({ jobs: j('own careers page') }).P14).toMatchObject({ strength: 'Medium' });
    expect(detect({ jobs: j('public web search') }).P14).toMatchObject({ strength: 'Weak' });
  });

  it('every finding keeps its evidence (URL and date)', () => {
    const f = detect({
      booking: {
        collector: 'booking',
        status: 'ok',
        ...base,
        data: { path: 'none', signals: [], plainContactForm: false, textOption: false, chat: [] }
      }
    });
    expect(f.P7.evidence).toEqual(E);
  });
});

describe('Kangaroo Contractors sample (McKinney TX, from the saved demo sample)', () => {
  it('PageSpeed mobile 48/100 with a 5.5 s LCP is a Strong speed problem', () => {
    const f = detect({
      pagespeed: {
        collector: 'pagespeed',
        status: 'ok',
        ...base,
        data: { performance: 48, lcpS: 5.5, cls: 0.1, tbtMs: 100 }
      }
    });
    expect(f.P8).toMatchObject({ found: 'yes', strength: 'Strong' });
    expect(f.P8.severity).toBeGreaterThanOrEqual(3);
  });
});
