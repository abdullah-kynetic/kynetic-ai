import { describe, expect, it } from 'vitest';
import { clientIp } from '@/server/security/with-api';

// SPEC-5-02-A9. Caddy appends the address it saw to X-Forwarded-For, so only the last entry is
// trusted. Anything a browser puts earlier in the header is ignored.
const req = (headers: Record<string, string>) =>
  new Request('http://localhost:3000/f/a/b/submit', {
    method: 'POST',
    headers
  });

describe('SPEC-5-02-A9 client IP for consent evidence', () => {
  it('SPEC-5-02-A9 a spoofed forwarded entry from the browser cannot set the stored IP', () => {
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4, 198.51.100.7' }))).toBe('198.51.100.7');
    expect(clientIp(req({ 'x-forwarded-for': '10.0.0.1,  203.0.113.5 ' }))).toBe('203.0.113.5');
    expect(clientIp(req({ 'x-forwarded-for': '198.51.100.8' }))).toBe('198.51.100.8');
  });

  it('SPEC-5-02-A9 an IPv6 peer is kept as written', () => {
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4, 2001:db8::42' }))).toBe('2001:db8::42');
  });

  it('SPEC-5-02-A9 with no forwarded header it falls back to x-real-ip, then unknown', () => {
    expect(clientIp(req({ 'x-real-ip': '198.51.100.9' }))).toBe('198.51.100.9');
    expect(clientIp(req({}))).toBe('unknown');
  });
});
