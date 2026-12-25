import { connect } from 'node:tls';
import { assertPublicUrl } from '../demo-generator/brand-pull';
import type { Evidence } from './types';

// The only network module of the problem scan. Passive rule (problem-signal-map.md section 6, step 8):
// plain GET reads of public pages and the PageSpeed Insights API, nothing else. No form is submitted, no
// call, text or email is sent, no browser is driven. Collectors receive a `PassiveFetcher`, so tests give
// them a fake and no test ever touches the network. A guard test fails if any other file in this folder
// calls fetch, names a method other than GET, or imports a sender.

export type PassivePage = {
  status: number;
  text: string;
  finalUrl: string;
  error: string | null;
  /** Response headers, lower-case names. Optional so a test fake can leave them out. */
  headers?: Record<string, string>;
  /** Milliseconds from request to the full body. Optional for the same reason. */
  elapsedMs?: number;
};
export type PassiveFetcher = (url: string, opts?: { timeoutMs?: number }) => Promise<PassivePage>;

export const PAGESPEED_HOST = 'www.googleapis.com';
const MAX_BYTES = 2_500_000;
const UA = 'Mozilla/5.0 (compatible; KyneticPublicRead/1.0; passive read)';

/** Real fetcher: GET only, public hosts only (private and local addresses are refused). */
export const passiveGet: PassiveFetcher = async (url, opts = {}) => {
  const t0 = Date.now();
  try {
    const u = new URL(url);
    if (u.hostname !== PAGESPEED_HOST) await assertPublicUrl(url);
    const res = await fetch(u, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
      headers: { 'User-Agent': UA, Accept: 'text/html,application/json' }
    });
    const buf = await res.arrayBuffer();
    return {
      status: res.status,
      text: new TextDecoder().decode(buf.slice(0, MAX_BYTES)),
      finalUrl: res.url || url,
      error: res.ok ? null : `http_${res.status}`,
      headers: Object.fromEntries([...res.headers.entries()].map(([k, v]) => [k.toLowerCase(), v])),
      elapsedMs: Date.now() - t0
    };
  } catch (e) {
    return { status: 0, text: '', finalUrl: url, error: e instanceof Error ? e.name : 'error' };
  }
};

export type PassiveCert = {
  /** The TLS handshake finished and the certificate chain was accepted. */
  valid: boolean;
  /** ISO date the certificate stops being valid, or null when it could not be read. */
  validTo: string | null;
  /** Organisation or common name of the issuer, so a reader can see who signed it. */
  issuer?: string | null;
  error: string | null;
};
export type CertFetcher = (host: string) => Promise<PassiveCert>;

/**
 * Reads the public certificate of a site: one ordinary TLS handshake on port 443, nothing sent after it.
 * Public hosts only (the same private and local refusal as `passiveGet`).
 */
export const passiveCert: CertFetcher = async (host) => {
  try {
    await assertPublicUrl(`https://${host}/`);
  } catch {
    return { valid: false, validTo: null, error: 'refused' };
  }
  return new Promise((resolve) => {
    const sock = connect({
      host,
      port: 443,
      servername: host,
      rejectUnauthorized: false,
      timeout: 10_000
    });
    const done = (c: PassiveCert) => {
      sock.destroy();
      resolve(c);
    };
    sock.once('secureConnect', () => {
      const cert = sock.getPeerCertificate();
      done({
        valid: sock.authorized,
        validTo: cert?.valid_to ? new Date(cert.valid_to).toISOString().slice(0, 10) : null,
        issuer: [cert?.issuer?.O ?? cert?.issuer?.CN].flat()[0] ?? null,
        error: sock.authorized ? null : String(sock.authorizationError)
      });
    });
    sock.once('timeout', () => done({ valid: false, validTo: null, error: 'timeout' }));
    sock.once('error', (e) => done({ valid: false, validTo: null, error: e.name || 'error' }));
  });
};

const CHALLENGE_MARKERS = [
  'one moment, please',
  'just a moment',
  'checking your browser',
  'cf-chl',
  'attention required',
  'enable javascript and cookies',
  'access denied',
  'captcha',
  '_incapsula_',
  'px-captcha'
];

/** A bot challenge or an error page instead of the real page. Treated as unknown, never as "no form". */
export function isChallenge(page: PassivePage | null): boolean {
  if (!page || page.status !== 200) return true;
  const head = page.text.slice(0, 6000).toLowerCase();
  if (page.text.length < 20_000 && CHALLENGE_MARKERS.some((m) => head.includes(m))) return true;
  return page.text.length < 300;
}

export function normUrl(site: string): string {
  const s = site.trim();
  if (!s) return '';
  return /^https?:\/\//i.test(s) ? s : `https://${s}`;
}

export function domainOf(site: string): string {
  try {
    return new URL(normUrl(site)).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export const today = (now: Date = new Date()) => now.toISOString().slice(0, 10);

export function evidence(url: string, note: string, date: string = today()): Evidence {
  return { url, date, note };
}
