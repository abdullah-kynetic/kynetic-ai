import { domainToASCII } from 'node:url';

// SPEC-2-10 section 3: hostnames are stored lowercase, punycode, no port, no trailing dot.

/** Hosts Kynetic itself serves. A client may never claim one. Kept in step with deploy/Caddyfile by a test. */
export const RESERVED_HOSTS: readonly string[] = [
  'portal.kyneticai.com',
  'www.kyneticai.com',
  'kyneticai.com',
  'mcp.kyneticai.com',
  'n8n.kyneticai.com',
  'crm.kyneticai.com',
  'localhost'
];
const RESERVED_SUFFIXES = ['.kyneticai.com', '.localhost', '.local', '.internal'];
const GRAMMAR = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * Public suffixes a client could type by mistake (SPEC-7-05 section 5). The repo has no public suffix
 * list library yet, so this is the common subset: country second levels and big shared hosts. Only the
 * suffix itself is refused; a name under it (book.shop.co.uk) is fine. See BUILD-NOTES-T7-A.
 */
export const PUBLIC_SUFFIXES: ReadonlySet<string> = new Set([
  'co.uk',
  'org.uk',
  'me.uk',
  'ltd.uk',
  'plc.uk',
  'net.uk',
  'ac.uk',
  'gov.uk',
  'sch.uk',
  'com.au',
  'net.au',
  'org.au',
  'id.au',
  'co.nz',
  'net.nz',
  'org.nz',
  'co.za',
  'org.za',
  'com.br',
  'net.br',
  'com.mx',
  'org.mx',
  'co.in',
  'net.in',
  'org.in',
  'co.jp',
  'ne.jp',
  'or.jp',
  'com.cn',
  'net.cn',
  'org.cn',
  'com.hk',
  'com.sg',
  'com.tw',
  'co.kr',
  'com.tr',
  'com.ar',
  'co.il',
  'com.my',
  'com.ph',
  'com.pk',
  'com.ng',
  'co.ke',
  'com.eg',
  'com.sa',
  'ae.org',
  'us.com',
  'uk.com',
  'eu.com',
  'github.io',
  'gitlab.io',
  'herokuapp.com',
  'vercel.app',
  'netlify.app',
  'pages.dev',
  'workers.dev',
  'web.app',
  'firebaseapp.com',
  'appspot.com',
  'azurewebsites.net',
  'cloudfront.net',
  'blogspot.com',
  'myshopify.com',
  'wixsite.com',
  'squarespace.com',
  'fly.dev',
  'onrender.com',
  'railway.app'
]);

export type HostCheck =
  | { ok: true; hostname: string }
  | {
      ok: false;
      reason: 'malformed' | 'too_long' | 'ip_literal' | 'reserved' | 'wildcard' | 'public_suffix';
    };

export function normalizeHostname(raw: string): HostCheck {
  let h = raw.trim().toLowerCase();
  if (h.endsWith('.')) h = h.slice(0, -1);
  if (h.includes('*')) return { ok: false, reason: 'wildcard' };
  if (!h || /[\s/?#@:\\]/.test(h)) {
    // a bare IPv6 literal or host:port both land here
    return { ok: false, reason: h.includes(':') ? 'ip_literal' : 'malformed' };
  }
  const ascii = domainToASCII(h);
  if (!ascii) return { ok: false, reason: 'malformed' };
  if (ascii.length > 253) return { ok: false, reason: 'too_long' };
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ascii)) return { ok: false, reason: 'ip_literal' };
  if (!GRAMMAR.test(ascii)) return { ok: false, reason: 'malformed' };
  if (isReservedHost(ascii)) return { ok: false, reason: 'reserved' };
  if (PUBLIC_SUFFIXES.has(ascii)) return { ok: false, reason: 'public_suffix' };
  return { ok: true, hostname: ascii };
}

/** A registrable name with nothing in front of it (shop.com, shop.co.uk): it cannot take a CNAME. */
export function isApexHost(hostname: string): boolean {
  const labels = hostname.split('.');
  return (
    labels.length === 2 || (labels.length === 3 && PUBLIC_SUFFIXES.has(labels.slice(1).join('.')))
  );
}

export function isReservedHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    RESERVED_HOSTS.includes(h) ||
    RESERVED_SUFFIXES.some((s) => h.endsWith(s)) ||
    h.startsWith('mcp.') ||
    h.startsWith('n8n.')
  );
}

/** Private ranges a Docker network or loopback address can be in. */
export function isInternalAddress(ip: string): boolean {
  return /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|fc|fd)/i.test(ip.trim());
}
