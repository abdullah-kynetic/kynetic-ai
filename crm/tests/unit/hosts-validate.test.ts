import { describe, expect, it } from 'vitest';
import { isApexHost, isPrivateAddress, normalizeHostname } from '@/server/hosts';
import { decideCustomHost, hostOnly, isPortalHost } from '@/server/hosts/routing';
import { BADGE, COPY, ERROR_TEXT, minutesFrom } from '@/app/dashboard/settings/domains/copy';

const reason = (raw: string) => {
  const r = normalizeHostname(raw);
  return r.ok ? 'ok' : r.reason;
};

describe('custom domain input rules (SPEC-7-05)', () => {
  it('SPEC-7-05-A7 invalid, reserved, IP, port, wildcard, public suffix and single-label names are refused; IDN is converted', () => {
    expect(reason('book..shop.com')).toBe('malformed');
    expect(reason('https://book.shop.com')).toBe('ip_literal'); // a scheme carries a colon
    expect(reason('book.shop.com/path')).toBe('malformed');
    expect(reason('book.shop.com:8443')).toBe('ip_literal');
    expect(reason('203.0.113.7')).toBe('ip_literal');
    expect(reason('::1')).toBe('ip_literal');
    expect(reason('*.shop.com')).toBe('wildcard');
    expect(reason('co.uk')).toBe('public_suffix');
    expect(reason('github.io')).toBe('public_suffix');
    expect(reason('shop')).toBe('malformed');
    expect(reason('localhost')).toBe('malformed'); // single label
    expect(reason('shop.localhost')).toBe('reserved');
    expect(reason('portal.kyneticai.com')).toBe('reserved');
    expect(reason('anything.kyneticai.com')).toBe('reserved');
    expect(
      reason(`${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.com`)
    ).toBe('too_long');
    expect(normalizeHostname('Book.Shop.co.uk.')).toEqual({
      ok: true,
      hostname: 'book.shop.co.uk'
    });
    expect(normalizeHostname('bücher.example')).toEqual({
      ok: true,
      hostname: 'xn--bcher-kva.example'
    });
  });

  it('an apex name gets address records, a subdomain gets a CNAME', () => {
    expect(isApexHost('shop.com')).toBe(true);
    expect(isApexHost('shop.co.uk')).toBe(true);
    expect(isApexHost('book.shop.com')).toBe(false);
    expect(isApexHost('book.shop.co.uk')).toBe(false);
  });

  it('private, loopback, link-local and shared addresses are never a valid target', () => {
    for (const ip of [
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '127.0.0.1',
      '169.254.1.1',
      '100.64.0.1',
      '::1',
      'fd00::1',
      'fe80::1'
    ])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ['203.0.113.7', '8.8.8.8', '2606:4700::1111'])
      expect(isPrivateAddress(ip), ip).toBe(false);
  });
});

describe('custom-host routing decisions', () => {
  const portal = 'https://portal.kyneticai.com';
  const url = (path: string) => new URL(`https://book.shop.com${path}`);
  const resolved = {
    tenantId: 't-1',
    isCanonical: true,
    canonicalHostname: 'book.shop.com',
    redirectToCanonical: false,
    tenantSlug: 'shop'
  };

  it('the portal, localhost, addresses and service names are never custom hosts', () => {
    expect(hostOnly('Book.Shop.com:443')).toBe('book.shop.com');
    expect(hostOnly('[::1]:3000')).toBe('[::1]');
    for (const h of ['portal.kyneticai.com', 'localhost', '127.0.0.1', '[::1]', 'app', ''])
      expect(isPortalHost(h, portal), h).toBe(true);
    expect(isPortalHost('book.shop.com', portal)).toBe(false);
  });

  it('only the public pages of the host tenant are served', () => {
    expect(decideCustomHost('book.shop.com', url('/'), resolved)).toMatchObject({
      kind: 'serve',
      rewriteTo: '/book/shop',
      origin: 'https://book.shop.com'
    });
    expect(decideCustomHost('book.shop.com', url('/book/shop/estimate'), resolved).kind).toBe(
      'serve'
    );
    expect(decideCustomHost('book.shop.com', url('/book/shopx'), resolved).kind).toBe('not_found');
    expect(decideCustomHost('book.shop.com', url('/dashboard'), resolved).kind).toBe('not_found');
    expect(decideCustomHost('book.shop.com', url('/'), null).kind).toBe('not_found');
  });
});

describe('Domains screen words (SPEC-7-05 section 10)', () => {
  it('every status has a badge and every error code reads in plain words', () => {
    expect(Object.keys(BADGE).sort()).toEqual(
      ['active', 'cert_failed', 'cert_pending', 'dns_lost', 'dns_verified', 'pending_dns'].sort()
    );
    for (const text of Object.values(ERROR_TEXT)) expect(text).not.toMatch(/[A-Z]{3,}_/);
    expect(COPY.tryAgain(minutesFrom(30))).toBe('Try again in 1 minute.');
    expect(COPY.tryAgain(minutesFrom(600))).toBe('Try again in 10 minutes.');
  });
});
