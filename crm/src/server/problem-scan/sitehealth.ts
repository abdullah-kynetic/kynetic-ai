import {
  domainOf,
  evidence,
  isChallenge,
  normUrl,
  today,
  type CertFetcher,
  type PassiveFetcher,
  type PassivePage
} from './passive';
import type { CollectorResult } from './types';

// Site-health signals in the spirit of web-check (github.com/Lissy93/web-check, MIT): plain GET reads of
// the public site only. Checks: HTTPS and certificate, http to https redirect, security headers,
// robots.txt, sitemap, and a broken or slow homepage. No port scan and nothing beyond the public pages.

/** Headers a normal public site is expected to send. Missing ones are a hint, never a primary problem. */
export const SECURITY_HEADERS = [
  'strict-transport-security',
  'content-security-policy',
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy'
] as const;

/** A homepage that takes longer than this to answer (seconds) is called slow. */
export const SLOW_RESPONSE_S = 3;
/** A certificate that ends within this many days is called "expiring soon". */
export const CERT_SOON_DAYS = 21;

export type SiteHealthData = {
  /** Homepage answered with a real page (not an error, not a bot challenge). */
  homepage: 'ok' | 'broken' | 'blocked';
  homepageStatus: number;
  responseS: number | null;
  slow: boolean;
  https: boolean | null;
  certValid: boolean | null;
  certValidTo: string | null;
  certIssuer: string | null;
  certDaysLeft: number | null;
  certExpiringSoon: boolean;
  httpRedirectsToHttps: boolean | null;
  securityHeadersPresent: string[];
  securityHeadersMissing: string[];
  robotsTxt: boolean | null;
  sitemap: boolean | null;
};

export type SiteHealthOutcome = {
  result: CollectorResult<Partial<SiteHealthData>>;
  /** The homepage as read, handed to the tech detector so the page is only fetched once. */
  page: PassivePage | null;
};

const looksLikeText = (p: PassivePage, re: RegExp) =>
  p.status === 200 && !/<html/i.test(p.text.slice(0, 500)) && re.test(p.text);

export async function collectSiteHealth(
  input: { website: string },
  fetcher: PassiveFetcher,
  certFetcher: CertFetcher | undefined,
  now: Date = new Date()
): Promise<SiteHealthOutcome> {
  const checkedAt = today(now);
  const base = { collector: 'sitehealth' as const, checkedAt };
  const url = normUrl(input.website);
  const host = domainOf(input.website);
  if (!url || !host)
    return {
      page: null,
      result: { ...base, status: 'unknown', data: {}, evidence: [], note: 'no website' }
    };
  const origin = new URL(url).origin;
  // Use the exact host the site is served from (www or not), not the bare domain.
  const hostName = new URL(url).hostname;
  const home = await fetcher(url, { timeoutMs: 20_000 });
  if (home.status === 0)
    return {
      page: null,
      result: {
        ...base,
        status: 'unknown',
        data: { homepage: 'broken', homepageStatus: 0 },
        evidence: [evidence(url, 'homepage did not answer', checkedAt)],
        note: `homepage could not be read (${home.error ?? 'no response'})`
      }
    };
  const blocked =
    home.status === 403 || home.status === 429 || (home.status === 200 && isChallenge(home));
  const broken = !blocked && home.status !== 200;
  const homepage: SiteHealthData['homepage'] = blocked ? 'blocked' : broken ? 'broken' : 'ok';
  const finalHttps = (() => {
    try {
      return new URL(home.finalUrl).protocol === 'https:';
    } catch {
      return null;
    }
  })();
  const headers = home.headers ?? {};
  const haveHeaders = Object.keys(headers).length > 0;
  const present = SECURITY_HEADERS.filter((h) => h in headers);
  const missing = SECURITY_HEADERS.filter((h) => !(h in headers));
  const responseS =
    home.elapsedMs === undefined ? null : Number((home.elapsedMs / 1000).toFixed(2));

  // http to https: read the plain-http address and see where it lands.
  let httpRedirects: boolean | null = null;
  if (/^https:/i.test(url)) {
    const plain = await fetcher(`http://${hostName}/`, { timeoutMs: 15_000 });
    if (plain.status !== 0) {
      try {
        httpRedirects = new URL(plain.finalUrl).protocol === 'https:';
      } catch {
        httpRedirects = null;
      }
    }
  }
  const robots = await fetcher(`${origin}/robots.txt`, { timeoutMs: 10_000 });
  const robotsOk =
    robots.status === 0 ? null : looksLikeText(robots, /user-agent|disallow|sitemap/i);
  let sitemapOk: boolean | null = null;
  const sitemapFromRobots =
    robots.status === 200 ? /^\s*sitemap:\s*(\S+)/im.exec(robots.text)?.[1] : undefined;
  // A sitemap named in robots.txt is only read when it is on the same site.
  const sameSite = (u: string | undefined) => {
    try {
      return !!u && new URL(u).hostname === hostName;
    } catch {
      return false;
    }
  };
  const sitemapUrl = sameSite(sitemapFromRobots) ? sitemapFromRobots! : `${origin}/sitemap.xml`;
  try {
    const sm = await fetcher(sitemapUrl, { timeoutMs: 10_000 });
    sitemapOk =
      sm.status === 0 ? null : sm.status === 200 && /<urlset|<sitemapindex|<loc>/i.test(sm.text);
  } catch {
    sitemapOk = null;
  }

  let certValid: boolean | null = null;
  let certValidTo: string | null = null;
  let certIssuer: string | null = null;
  let certDaysLeft: number | null = null;
  if (certFetcher && /^https:/i.test(url)) {
    const c = await certFetcher(hostName);
    if (c.error !== 'refused' && c.error !== 'timeout') {
      certValid = c.valid;
      certValidTo = c.validTo;
      certIssuer = c.issuer ?? null;
      if (c.validTo)
        certDaysLeft = Math.floor((Date.parse(c.validTo) - now.getTime()) / 86_400_000);
    }
  }
  const https = finalHttps === null ? null : finalHttps && certValid !== false;

  const data: SiteHealthData = {
    homepage,
    homepageStatus: home.status,
    responseS,
    slow: responseS !== null && responseS > SLOW_RESPONSE_S,
    https,
    certValid,
    certValidTo,
    certIssuer,
    certDaysLeft,
    certExpiringSoon: certDaysLeft !== null && certDaysLeft >= 0 && certDaysLeft <= CERT_SOON_DAYS,
    httpRedirectsToHttps: httpRedirects,
    securityHeadersPresent: haveHeaders ? [...present] : [],
    securityHeadersMissing: haveHeaders ? [...missing] : [],
    robotsTxt: robotsOk,
    sitemap: sitemapOk
  };
  return {
    page: home,
    result: {
      ...base,
      status: homepage === 'blocked' ? 'unknown' : 'ok',
      data,
      evidence: [
        evidence(url, 'homepage read: response, headers, https, robots.txt and sitemap', checkedAt)
      ],
      note: homepage === 'blocked' ? 'homepage showed a bot challenge or refused the read' : ''
    }
  };
}
