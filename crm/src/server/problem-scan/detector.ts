import { EVIDENCE_WEIGHT, PROBLEM_IDS, type ProblemId } from './catalog';
import type { AdsData } from './ads';
import type { GbpData } from './gbp';
import type { Posting } from './jobs';
import type { PageSpeedData } from './pagespeed';
import type { ReviewsData } from './reviews';
import type { SearchData } from './search';
import type { BookingData, SiteData } from './site';
import type { SizeData } from './size';
import type { SiteHealthData } from './sitehealth';
import type { TechData } from './tech';
import type { UnlighthouseData } from './unlighthouse';
import type { Evidence, Finding, Findings, FindingStrength, Signals, Strength } from './types';

// The section 2 rules of Strategy/problem-signal-map.md, applied to collector output. Port of
// Tools/problem-scan/detector.py. "Unknown" is never turned into "no": a missing or unreadable collector
// gives found = unknown and severity 0.

export type DetectContext = { phoneLineType?: string };

const ok = (s: Signals, k: keyof Signals) => s[k]?.status === 'ok';
const d = <T>(s: Signals, k: keyof Signals) => (s[k]?.data ?? {}) as T;
const ev = (s: Signals, k: keyof Signals): Evidence[] => s[k]?.evidence ?? [];

type Cand = { sev: 1 | 2 | 3; strength: Strength; reason: string; evidence: Evidence[] };

/** Collects candidates for one problem. The best by severity x weight wins; the rest are listed in the reason. */
class Cands {
  items: Cand[] = [];
  checked = false;
  saw() {
    this.checked = true;
  }
  add(sev: number, strength: Strength, reason: string, evidence: Evidence[]) {
    this.checked = true;
    if (sev >= 1)
      this.items.push({ sev: Math.min(3, sev) as 1 | 2 | 3, strength, reason, evidence });
  }
  finish(): Finding {
    if (this.items.length) {
      const best = this.items.toSorted(
        (a, b) =>
          b.sev * EVIDENCE_WEIGHT[b.strength] - a.sev * EVIDENCE_WEIGHT[a.strength] || b.sev - a.sev
      )[0];
      const others = this.items.filter((c) => c.reason !== best.reason).map((c) => c.reason);
      return {
        found: 'yes',
        severity: best.sev,
        strength: best.strength,
        evidence: best.evidence,
        reason: best.reason + (others.length ? `; also: ${others.join('; ')}` : '')
      };
    }
    if (this.checked)
      return {
        found: 'no',
        severity: 0,
        strength: 'None',
        evidence: [],
        reason: 'checked, signal not seen'
      };
    return {
      found: 'unknown',
      severity: 0,
      strength: 'None',
      evidence: [],
      reason: 'no data collected for this problem'
    };
  }
}

const complaint = (s: Signals, pid: ProblemId) =>
  ok(s, 'reviews') ? d<ReviewsData>(s, 'reviews').complaints?.[pid] : undefined;

function p1(s: Signals): Finding {
  const c = new Cands();
  const comp = complaint(s, 'P1');
  if (comp) {
    if (comp.count)
      c.add(
        comp.count >= 2 ? 3 : 2,
        'Medium',
        `${comp.count} review(s) mention slow or missing replies`,
        ev(s, 'reviews')
      );
    else c.saw();
  }
  if (ok(s, 'site')) {
    const x = d<SiteData>(s, 'site');
    const instant = x.chatWidgets.length || x.bookingTools.length || x.textUs;
    if (x.hasContactOrEstimateForm && !instant) {
      const mailto = x.forms.some((f) => f.type === 'mailto');
      c.add(
        mailto ? 2 : 1,
        'Weak',
        `${mailto ? 'form posts to email (mailto)' : 'web form but no chat, text or booking option'}; the confirmation text cannot be seen without submitting, so this is a hint only`,
        ev(s, 'site')
      );
    } else c.saw();
  }
  return c.finish();
}

function p2(s: Signals, ctx: DetectContext): Finding {
  const c = new Cands();
  const comp = complaint(s, 'P2');
  if (comp) {
    if (comp.count)
      c.add(
        comp.count >= 2 ? 3 : 2,
        'Medium',
        `${comp.count} review(s) mention unreturned or unanswered calls`,
        ev(s, 'reviews')
      );
    else c.saw();
  }
  const lt = (ctx.phoneLineType ?? '').toLowerCase();
  if (ok(s, 'site')) {
    const x = d<SiteData>(s, 'site');
    const noText = !(x.textUs || x.chatWidgets.length);
    if (noText && ['landline', 'voip', 'fixedvoip', 'fixed_voip'].includes(lt))
      c.add(
        1,
        'Weak',
        `listed number is a ${lt} and the site offers no text or chat option`,
        ev(s, 'site')
      );
    else if (noText && !x.afterHoursWording)
      c.add(
        1,
        'Weak',
        'no text or chat option and no after-hours wording on the site',
        ev(s, 'site')
      );
    else c.saw();
  }
  return c.finish();
}

function p3(s: Signals): Finding {
  const c = new Cands();
  const comp = complaint(s, 'P3');
  if (comp) {
    if (comp.count)
      c.add(
        comp.count >= 2 ? 3 : 2,
        'Medium',
        `${comp.count} review(s) say a quote or estimate was not followed up`,
        ev(s, 'reviews')
      );
    else c.saw();
  }
  return c.finish();
}

function p4(s: Signals): Finding {
  const c = new Cands();
  if (ok(s, 'size') && ok(s, 'site')) {
    const z = d<SizeData>(s, 'size');
    const years = z.signals.years_in_business;
    const src = z.sources.years_in_business ?? '';
    const x = d<SiteData>(s, 'site');
    if (years !== undefined) {
      const nothingBack = !x.referral && !x.newsletter;
      const strength: Strength = /registration/.test(src) ? 'Medium' : 'Weak';
      if (years >= 8 && nothingBack)
        c.add(
          years >= 15 ? 2 : 1,
          strength,
          `about ${years} years in business (${src}) and no referral or newsletter content on the site`,
          ev(s, 'site')
        );
      else c.saw();
    }
  }
  return c.finish();
}

function p5(s: Signals): Finding {
  const c = new Cands();
  if (ok(s, 'reviews')) {
    const r = d<ReviewsData>(s, 'reviews');
    const e = ev(s, 'reviews');
    if (r.ratioToMedian !== undefined && r.ratioToMedian !== null) {
      const ratio = r.ratioToMedian;
      const sev = ratio < 0.25 ? 3 : ratio < 0.5 ? 2 : ratio < 0.75 ? 1 : 0;
      if (sev)
        c.add(
          sev,
          'Strong',
          `${r.reviewCount} reviews vs a competitor median of ${r.competitorMedianReviews} (${Math.round(ratio * 100)}%)`,
          e
        );
      else c.saw();
    } else if (r.reviewCount !== null && r.reviewCount !== undefined && r.reviewCount < 25) {
      c.add(1, 'Medium', `only ${r.reviewCount} reviews (no competitor set to compare)`, e);
    }
    if (r.daysSinceNewest !== undefined) {
      const days = r.daysSinceNewest;
      const sev = days > 365 ? 3 : days > 180 ? 2 : days > 90 ? 1 : 0;
      if (sev) c.add(sev, 'Strong', `newest review is ${days} days old (${r.newestReviewDate})`, e);
      else c.saw();
    }
  }
  return c.finish();
}

function p6(s: Signals): Finding {
  const c = new Cands();
  if (ok(s, 'reviews')) {
    const r = d<ReviewsData>(s, 'reviews');
    const e = ev(s, 'reviews');
    const share = r.ownerReplyShare;
    if (share !== undefined && share !== null && (r.recentSampleSize ?? 0) >= 5) {
      const sev = share < 0.25 ? 3 : share < 0.5 ? 2 : share < 0.75 ? 1 : 0;
      if (sev)
        c.add(
          sev,
          'Strong',
          `owner replied to ${Math.round(share * 100)}% of ${r.recentSampleSize} recent reviews`,
          e
        );
      else c.saw();
    }
    if (r.unansweredLow)
      c.add(2, 'Strong', `${r.unansweredLow} low review(s) with no owner reply`, e);
  }
  return c.finish();
}

function p7(s: Signals): Finding {
  const c = new Cands();
  if (ok(s, 'booking')) {
    const b = d<BookingData>(s, 'booking');
    if (b.path === 'none')
      c.add(
        3,
        'Strong',
        'no form, estimate button or booking tool found on the pages read',
        ev(s, 'booking')
      );
    else if (b.path === 'contact_form_only')
      c.add(
        1,
        'Strong',
        'only a generic contact form, no estimate or booking wording',
        ev(s, 'booking')
      );
    else c.saw();
  }
  return c.finish();
}

/**
 * Extra P8 evidence from the free site checks (site health, tech stack, whole-site Lighthouse). Anything that
 * is a judgment call is Weak, and a Weak finding can never be the primary problem (score.ts).
 */
function p8Extras(s: Signals, c: Cands) {
  if (ok(s, 'sitehealth')) {
    const h = d<SiteHealthData>(s, 'sitehealth');
    const e = ev(s, 'sitehealth');
    let seen = false;
    if (h.homepage === 'broken') {
      c.add(3, 'Strong', `homepage returned HTTP ${h.homepageStatus} instead of a page`, e);
      seen = true;
    }
    if (h.certDaysLeft !== null && h.certDaysLeft < 0) {
      c.add(
        3,
        'Strong',
        `security certificate expired on ${h.certValidTo}: browsers warn visitors`,
        e
      );
      seen = true;
    } else if (h.certValid === false) {
      c.add(
        3,
        'Strong',
        'security certificate is not accepted by browsers: visitors see a warning',
        e
      );
      seen = true;
    } else if (h.https === false) {
      c.add(2, 'Strong', 'site is served without HTTPS: browsers mark it "Not secure"', e);
      seen = true;
    } else if (h.certExpiringSoon) {
      c.add(
        1,
        'Strong',
        `security certificate ends in ${h.certDaysLeft} day(s), on ${h.certValidTo}`,
        e
      );
      seen = true;
    }
    if (h.https !== false && h.httpRedirectsToHttps === false) {
      c.add(1, 'Weak', 'the plain http address does not redirect to https', e);
      seen = true;
    }
    if (h.responseS !== null && h.slow) {
      c.add(
        h.responseS > 6 ? 2 : 1,
        h.responseS > 6 ? 'Medium' : 'Weak',
        `homepage took ${h.responseS} s to answer`,
        e
      );
      seen = true;
    }
    if (h.securityHeadersMissing.length >= 4) {
      c.add(1, 'Weak', `missing security headers: ${h.securityHeadersMissing.join(', ')}`, e);
      seen = true;
    }
    if (h.robotsTxt === false && h.sitemap === false) {
      c.add(
        1,
        'Weak',
        'no robots.txt and no sitemap found (search engines get no map of the site)',
        e
      );
      seen = true;
    }
    if (!seen) c.saw();
  }
  if (ok(s, 'tech')) {
    const t = d<TechData>(s, 'tech');
    const e = ev(s, 'tech');
    const year = Number((s.tech?.checkedAt ?? '').slice(0, 4)) || new Date().getFullYear();
    const hard = t.oldSigns.filter((n) => /flash|frontpage/i.test(n));
    if (hard.length)
      c.add(2, 'Medium', `built with an abandoned technology (${hard.join(', ')})`, e);
    else if (t.oldSigns.length)
      c.add(1, 'Weak', `signs of an old site build (${t.oldSigns.join(', ')})`, e);
    else if (t.copyrightYear !== null && year - t.copyrightYear >= 3)
      c.add(1, 'Weak', `footer still says copyright ${t.copyrightYear}`, e);
    else c.saw();
  }
  if (ok(s, 'unlighthouse')) {
    const u = d<UnlighthouseData>(s, 'unlighthouse');
    const avg = u.averagePerformance;
    if (avg !== null && avg !== undefined && (u.pagesScanned ?? 0) >= 2) {
      const sev = avg < 50 ? 2 : avg < 75 ? 1 : 0;
      if (sev)
        c.add(
          sev,
          sev >= 2 ? 'Medium' : 'Weak',
          `whole-site Lighthouse average ${avg}/100 over ${u.pagesScanned} pages (lowest ${u.worst?.path ?? '?'} at ${u.worst?.performance ?? '?'})`,
          ev(s, 'unlighthouse')
        );
      else c.saw();
    }
  }
}

function p8(s: Signals): Finding {
  const c = new Cands();
  if (ok(s, 'pagespeed')) {
    const p = d<PageSpeedData>(s, 'pagespeed');
    const perf = p.performance ?? 100;
    let sev = perf < 30 ? 3 : perf < 50 ? 2 : perf < 75 ? 1 : 0;
    const extra: string[] = [];
    if (perf < 75) {
      if (p.lcpS && p.lcpS > 4) {
        sev += 1;
        extra.push(`LCP ${p.lcpS.toFixed(1)} s`);
      }
      if (p.cls && p.cls > 0.25) {
        sev += 1;
        extra.push(`layout shift ${p.cls.toFixed(2)}`);
      }
    }
    if (sev)
      c.add(
        Math.min(sev, 3),
        'Strong',
        `mobile PageSpeed ${perf}/100${extra.length ? ` (${extra.join(', ')})` : ''}`,
        ev(s, 'pagespeed')
      );
    else c.saw();
    // Real visitors (Chrome field data) back the lab score when Google has them.
    const f = p.field;
    if (f && (f.category === 'SLOW' || (f.lcpS ?? 0) > 4))
      c.add(
        2,
        'Strong',
        `real visitors on phones wait ${f.lcpS ?? '?'} s for the main content (Google real-user data, ${f.scope === 'url' ? 'this page' : 'whole site'})`,
        ev(s, 'pagespeed')
      );
  }
  p8Extras(s, c);
  if (ok(s, 'site')) {
    const x = d<SiteData>(s, 'site');
    if (!x.viewport) c.add(3, 'Strong', 'no mobile viewport tag on the homepage', ev(s, 'site'));
    else if (!x.gallery)
      c.add(
        1,
        'Weak',
        'no gallery or project photos link found (design is a judgment call)',
        ev(s, 'site')
      );
    else c.saw();
  }
  return c.finish();
}

function p9(s: Signals): Finding {
  const c = new Cands();
  if (ok(s, 'ads')) {
    const a = d<AdsData>(s, 'ads');
    if (a.competitorsChecked >= 1) {
      if (a.self.activeAds > 0) c.saw();
      else {
        const longRun = a.competitors.filter((x) => (x.longestRunningDays ?? 0) >= 180);
        const anyRun = a.competitors.filter((x) => x.activeAds > 0);
        if (longRun.length >= 2)
          c.add(
            3,
            'Strong',
            `0 active Meta ads; ${longRun.length} local competitors have ads running 6+ months`,
            ev(s, 'ads')
          );
        else if (longRun.length === 1)
          c.add(
            2,
            'Strong',
            '0 active Meta ads; 1 local competitor has ads running 6+ months',
            ev(s, 'ads')
          );
        else if (anyRun.length)
          c.add(
            1,
            'Strong',
            `0 active Meta ads; ${anyRun.length} local competitor(s) run ads`,
            ev(s, 'ads')
          );
        else c.saw();
      }
    }
  }
  return c.finish();
}

function p10(s: Signals): Finding {
  const c = new Cands();
  if (ok(s, 'gbp')) {
    const g = d<GbpData>(s, 'gbp');
    let sev = 0;
    const why: string[] = [];
    if (g.photos !== undefined && g.photos < 10) {
      sev += 2;
      why.push(`${g.photos} photos`);
    }
    if (g.postsLast90d === 0) {
      sev += 1;
      why.push('no posts in 90 days');
    }
    if ('hours' in g && !g.hours) {
      sev += 1;
      why.push('no hours');
    }
    if (Array.isArray(g.categories) && g.categories.length < 2) {
      sev += 1;
      why.push('one category');
    }
    if (sev) c.add(Math.min(sev, 3), 'Medium', `profile gaps: ${why.join(', ')}`, ev(s, 'gbp'));
    else c.saw();
  }
  return c.finish();
}

function p11(s: Signals): Finding {
  const c = new Cands();
  if (ok(s, 'site')) {
    if (!d<SiteData>(s, 'site').referral)
      c.add(1, 'Weak', 'no referral program or page found on the site', ev(s, 'site'));
    else c.saw();
  }
  return c.finish();
}

function p12(s: Signals): Finding {
  const c = new Cands();
  const comp = complaint(s, 'P12');
  if (comp) {
    if (comp.count)
      c.add(
        comp.count >= 2 ? 3 : 2,
        'Weak',
        `${comp.count} review(s) mention missed or no-show appointments`,
        ev(s, 'reviews')
      );
    else c.saw();
  }
  return c.finish();
}

function p13(s: Signals): Finding {
  const c = new Cands();
  if (ok(s, 'search')) {
    const x = d<SearchData>(s, 'search');
    if (x.position === null)
      c.add(
        3,
        'Medium',
        `not in the first ${x.resultsSeen} results for '${x.query}'`,
        ev(s, 'search')
      );
    else if (x.position > 5)
      c.add(1, 'Medium', `ranks #${x.position} for '${x.query}'`, ev(s, 'search'));
    else c.saw();
  }
  return c.finish();
}

function p14(s: Signals): Finding {
  const c = new Cands();
  if (ok(s, 'jobs')) {
    const x = d<{ postings: Posting[]; searched: boolean }>(s, 'jobs');
    if (x.postings.length) {
      const own = x.postings.some((p) => p.source === 'own careers page');
      const roles = [...new Set(x.postings.flatMap((p) => p.roles))].toSorted().slice(0, 3);
      c.add(2, own ? 'Medium' : 'Weak', `office role posted: ${roles.join(', ')}`, ev(s, 'jobs'));
    } else if (x.searched) c.saw();
  }
  return c.finish();
}

export function detect(signals: Signals, ctx: DetectContext = {}): Findings {
  const rules: Record<ProblemId, Finding> = {
    P1: p1(signals),
    P2: p2(signals, ctx),
    P3: p3(signals),
    P4: p4(signals),
    P5: p5(signals),
    P6: p6(signals),
    P7: p7(signals),
    P8: p8(signals),
    P9: p9(signals),
    P10: p10(signals),
    P11: p11(signals),
    P12: p12(signals),
    P13: p13(signals),
    P14: p14(signals)
  };
  return Object.fromEntries(PROBLEM_IDS.map((id) => [id, rules[id]])) as Findings;
}

export type { FindingStrength };
