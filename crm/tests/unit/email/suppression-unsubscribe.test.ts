import { describe, expect, it } from 'vitest';
import {
  blocksStream,
  buildMarketingEnvelope,
  classifyBounce,
  createUnsubscribeToken,
  maskAddress,
  mergeSuppression,
  softBouncesPromote,
  verifyUnsubscribeToken
} from '@/server/email';

const SECRET = 'unit-test-unsub-secret-0123456789';
const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';

describe('SPEC-6-04 unsubscribe and suppression rules', () => {
  it('SPEC-6-04-A6 a soft bounce does not suppress; the third in 30 days does', () => {
    const now = new Date('2026-12-16T00:00:00Z');
    const d = (days: number) => new Date(now.getTime() - days * 86_400_000);
    expect(classifyBounce('Temporary')).toBe('soft');
    expect(classifyBounce(undefined)).toBe('soft');
    expect(classifyBounce('Permanent')).toBe('hard');
    expect(softBouncesPromote([d(0), d(5)], now)).toBe(false);
    expect(softBouncesPromote([d(0), d(5), d(29)], now)).toBe(true);
    expect(softBouncesPromote([d(0), d(5), d(31)], now)).toBe(false);
  });

  it('SPEC-6-04-A11 precedence: marketing never downgrades all; complained beats bounced', () => {
    const all = { scope: 'all', reason: 'bounced' } as const;
    const mk = { scope: 'marketing', reason: 'unsubscribed' } as const;
    const comp = { scope: 'all', reason: 'complained' } as const;
    expect(mergeSuppression(all, mk)).toEqual(all);
    expect(mergeSuppression(mk, all).scope).toBe('all');
    expect(mergeSuppression(all, comp)).toEqual(comp);
    expect(mergeSuppression(comp, { scope: 'all', reason: 'bounced' })).toEqual(comp);
    expect(mergeSuppression(null, mk)).toEqual(mk);
  });

  it('SPEC-6-04-A5 a marketing-scope row blocks the marketing stream but not the system stream', () => {
    const mk = { scope: 'marketing', reason: 'unsubscribed' } as const;
    expect(blocksStream(mk, 'marketing')).toBe(true);
    expect(blocksStream(mk, 'system')).toBe(false);
    expect(blocksStream({ scope: 'all', reason: 'bounced' }, 'system')).toBe(true);
    expect(blocksStream(null, 'marketing')).toBe(false);
  });

  it('SPEC-6-04-A10 a bad or tampered token gives the same null as an unknown one', () => {
    const good = createUnsubscribeToken(SECRET, {
      tenantId: T1,
      address: 'A@x.test'
    });
    expect(verifyUnsubscribeToken(SECRET, good)?.address).toBe('a@x.test');
    expect(verifyUnsubscribeToken(SECRET, good + 'x')).toBeNull();
    expect(verifyUnsubscribeToken(SECRET, 'garbage')).toBeNull();
    expect(verifyUnsubscribeToken('other-secret', good)).toBeNull();
    expect(verifyUnsubscribeToken(undefined, good)).toBeNull();
  });

  it('SPEC-6-04-A8 a token cannot be replayed across tenants', () => {
    const good = createUnsubscribeToken(SECRET, {
      tenantId: T1,
      address: 'a@x.test'
    });
    const [body, mac] = good.split('.') as [string, string];
    const fields = Buffer.from(body, 'base64url').toString().split('.');
    fields[0] = T2;
    const forged = `${Buffer.from(fields.join('.')).toString('base64url')}.${mac}`;
    expect(verifyUnsubscribeToken(SECRET, forged)).toBeNull();
  });

  it('SPEC-6-04-A9 marketing email carries List-Unsubscribe headers and address; no address refuses', () => {
    const base = {
      secret: SECRET,
      baseUrl: 'https://portal.example.test/',
      tenantId: T1,
      address: 'a@x.test',
      businessName: 'Acme Roofing'
    };
    const env = buildMarketingEnvelope({
      ...base,
      businessAddress: '1 Main St, Dallas TX'
    });
    expect(env.headers['List-Unsubscribe']).toMatch(
      /^<https:\/\/portal\.example\.test\/api\/email\/unsubscribe\?t=/
    );
    expect(env.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(env.footerText).toContain('1 Main St, Dallas TX');
    expect(env.footerHtml).toContain('Unsubscribe</a>');
    expect(() => buildMarketingEnvelope({ ...base, businessAddress: '  ' })).toThrow();
    expect(() =>
      buildMarketingEnvelope({
        ...base,
        secret: undefined,
        businessAddress: 'x'
      })
    ).toThrow();
  });

  it('masks addresses for logs', () => {
    expect(maskAddress('Alice@Domain.com')).toBe('a***@d***.com');
  });
});
