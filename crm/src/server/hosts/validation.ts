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

export type HostCheck =
  | { ok: true; hostname: string }
  | { ok: false; reason: 'malformed' | 'too_long' | 'ip_literal' | 'reserved' };

export function normalizeHostname(raw: string): HostCheck {
  let h = raw.trim().toLowerCase();
  if (h.endsWith('.')) h = h.slice(0, -1);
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
  return { ok: true, hostname: ascii };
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
