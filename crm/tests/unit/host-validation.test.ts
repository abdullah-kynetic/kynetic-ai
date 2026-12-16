import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RESERVED_HOSTS, isReservedHost, normalizeHostname } from '@/server/hosts/validation';

describe('host validation (SPEC-2-10)', () => {
  it('SPEC-2-10-A8 normalizes case, trailing dot and IDN to punycode', () => {
    expect(normalizeHostname('Book.TheirShop.com.')).toEqual({
      ok: true,
      hostname: 'book.theirshop.com'
    });
    expect(normalizeHostname('bücher.example.com')).toEqual({
      ok: true,
      hostname: 'xn--bcher-kva.example.com'
    });
  });
  it('SPEC-2-10-A8 rejects bad grammar, ports, paths, IPs and long names', () => {
    for (const bad of [
      '',
      'nodot',
      'a b.com',
      'x.com:8080',
      'x.com/path',
      '-a.com',
      'a-.com',
      'a..com'
    ])
      expect(normalizeHostname(bad).ok, bad).toBe(false);
    expect(normalizeHostname('10.0.0.1')).toMatchObject({ ok: false, reason: 'ip_literal' });
    expect(
      normalizeHostname(
        `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.${'e'.repeat(20)}.com`
      )
    ).toMatchObject({ ok: false });
  });
  it('SPEC-2-10-A8 reserved hosts and Kynetic subdomains cannot be claimed', () => {
    for (const h of [
      'portal.kyneticai.com',
      'anything.kyneticai.com',
      'mcp.client.com',
      'n8n.client.com',
      'localhost'
    ])
      expect(isReservedHost(h), h).toBe(true);
    expect(normalizeHostname('www.kyneticai.com')).toMatchObject({ ok: false, reason: 'reserved' });
    expect(isReservedHost('book.theirshop.com')).toBe(false);
  });
  it('SPEC-2-10-A9 every literal hostname in deploy/Caddyfile is reserved', () => {
    const caddy = readFileSync('deploy/Caddyfile', 'utf8');
    const sites = caddy
      .split('\n')
      .filter((l) => /\{\s*$/.test(l) && !l.startsWith('\t') && !l.startsWith('#'))
      .flatMap((l) => l.replace(/\{\s*$/, '').split(/[\s,]+/))
      .filter((x) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(x) && !x.includes('{$'));
    for (const s of sites) expect(RESERVED_HOSTS, s).toContain(s.toLowerCase());
  });
});
