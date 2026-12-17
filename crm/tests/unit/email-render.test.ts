import { describe, expect, it } from 'vitest';
import {
  classifyClick,
  createLinkToken,
  isCountedClick,
  trackedUrl,
  verifyLinkToken
} from '@/server/email/link-token';
import { STARTERS } from '@/server/email/starters';
import {
  contrastWarnings,
  parseTemplateBlocks,
  type TemplateBlock
} from '@/server/email/template-blocks';
import { renderTemplate, TemplateRenderError } from '@/server/email/template-render';
import { stepOutcome, type EmailStepResult } from '@/server/email/sequence-step';

const TENANT = '11111111-1111-4111-8111-111111111111';
const MESSAGE = '22222222-2222-4222-8222-222222222222';
const SECRET = 'l'.repeat(40);
const UNSUB = 'https://portal.example.test/u/token-abc';

const footer = {
  businessName: 'Acme Roofing',
  businessAddress: '1 Main St, Springfield',
  unsubscribeUrl: UNSUB
};
const base = (blocks: TemplateBlock[], over: Partial<Parameters<typeof renderTemplate>[0]> = {}) =>
  renderTemplate({
    kind: 'marketing',
    subject: 'Hello {{first_name}}',
    blocks,
    merge: { first_name: 'Sam', business_name: 'Acme Roofing' },
    footer,
    ...over
  });

const sample: TemplateBlock[] = [
  { type: 'heading', text: 'Spring offer', level: 1 },
  {
    type: 'text',
    text: 'Hi {{first_name}}, see [our offer](https://acme.example/offer).'
  },
  {
    type: 'button',
    text: 'Book now',
    url: 'https://acme.example/book',
    color: '#1f4fd8',
    textColor: '#ffffff'
  },
  { type: 'text', text: 'Or call [us](tel:+15555550123).' },
  { type: 'footer' }
];

describe('SPEC-6-05 email template rendering', () => {
  it('SPEC-6-05-A1: the plain-text part carries the same links and the unsubscribe URL', () => {
    const r = base(sample);
    for (const link of [
      'https://acme.example/offer',
      'https://acme.example/book',
      'tel:+15555550123'
    ]) {
      expect(r.html).toContain(link);
      expect(r.text).toContain(link);
    }
    expect(r.text).toContain(UNSUB);
    expect(r.html).toContain(UNSUB);
    expect(r.text).toContain('Hi Sam');
    expect(r.subject).toBe('Hello Sam');
    expect(r.links).toEqual([
      'https://acme.example/offer',
      'https://acme.example/book',
      'tel:+15555550123'
    ]);
  });

  it('SPEC-6-05-A2: a marketing template cannot be saved or rendered without the footer', () => {
    const noFooter = sample.filter((b) => b.type !== 'footer');
    const parsed = parseTemplateBlocks('marketing', noFooter);
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.problems.map((p) => p.code)).toContain('footer_required');
    expect(() => base(noFooter)).toThrow(TemplateRenderError);
    // a footer with no business address or unsubscribe link is refused too
    expect(() => base(sample, { footer: { ...footer, businessAddress: null } })).toThrow(
      /business address/
    );
    // a system template needs no footer block and never gets an unsubscribe link
    const sys = base(noFooter, {
      kind: 'system',
      footer: { ...footer, unsubscribeUrl: null }
    });
    expect(sys.text).toContain('Acme Roofing');
    expect(sys.html).not.toContain('Unsubscribe');
  });

  it('SPEC-6-05-A3: <script> renders escaped and javascript: links are refused', () => {
    const evil: TemplateBlock[] = [
      { type: 'heading', text: '<script>alert(1)</script>', level: 2 },
      {
        type: 'text',
        text: 'Hi <img src=x onerror=alert(1)> [click](javascript:alert(1))'
      },
      { type: 'footer' }
    ];
    // saving refuses the javascript: link outright
    const saved = parseTemplateBlocks('marketing', evil);
    expect(saved.ok).toBe(false);
    expect(
      parseTemplateBlocks('marketing', [
        { type: 'button', text: 'Go', url: 'javascript:alert(1)' },
        { type: 'footer' }
      ]).ok
    ).toBe(false);
    // even if such blocks reach the renderer, nothing executable comes out
    const r = base(evil);
    expect(r.html).not.toMatch(/<script/i);
    expect(r.html).toContain('&lt;script&gt;');
    expect(r.html).not.toMatch(/<img src=x/i);
    expect(r.html).not.toMatch(/href="javascript:/i);
    expect(r.links).toEqual([]);
    // a contact's name can never add markup or a link
    const named = base(sample, {
      merge: {
        first_name: '[x](https://evil.example) <b>',
        business_name: 'Acme'
      }
    });
    expect(named.html).not.toContain('https://evil.example"');
    expect(named.html).toContain('&lt;b&gt;');
    expect(named.links).not.toContain('https://evil.example');
  });

  it('SPEC-6-05-A4: tracking off keeps original URLs; on, web links use /l/ tokens and unsubscribe stays direct', () => {
    const off = base(sample);
    expect(off.html).toContain('href="https://acme.example/book"');
    expect(off.html).not.toContain('/l/');

    const track = (i: number) =>
      trackedUrl(
        'https://portal.example.test',
        createLinkToken(SECRET, {
          tenantId: TENANT,
          messageId: MESSAGE,
          index: i
        })
      );
    const on = base(sample, { track });
    expect(on.html).not.toContain('href="https://acme.example/book"');
    expect(on.html).toContain(`href="${track(1)}"`);
    expect(on.text).toContain(track(0));
    // tel: is not tracked; the unsubscribe link is never tracked
    expect(on.html).toContain('href="tel:+15555550123"');
    expect(on.html).toContain(`href="${UNSUB}"`);
    expect(on.text).toContain(UNSUB);
    // the link map still holds the real targets
    expect(on.links[1]).toBe('https://acme.example/book');
    // the token round-trips; any change to it fails
    const token = createLinkToken(SECRET, {
      tenantId: TENANT,
      messageId: MESSAGE,
      index: 1
    });
    expect(verifyLinkToken(SECRET, token)).toEqual({
      tenantId: TENANT,
      messageId: MESSAGE,
      index: 1
    });
    expect(verifyLinkToken(SECRET, `${token}x`)).toBeNull();
    expect(verifyLinkToken('o'.repeat(40), token)).toBeNull();
    expect(verifyLinkToken(undefined, token)).toBeNull();
  });

  it('SPEC-6-05-A6: bot and link-scanner clicks are non-human and not counted', () => {
    const ua = (userAgent: string | null, method = 'GET') => classifyClick({ method, userAgent });
    expect(
      ua('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17 Safari')
    ).toBe('human');
    expect(ua('Googlebot/2.1 (+http://www.google.com/bot.html)')).toBe('bot');
    expect(ua('Mozilla/5.0 (compatible; Barracuda Sentinel)')).toBe('bot');
    expect(ua(null)).toBe('bot');
    expect(ua('Mozilla/5.0 (Windows NT 10.0) Chrome/120', 'HEAD')).toBe('bot');
    expect(ua('Mozilla/5.0')).toBe('apple_proxy');
    expect(isCountedClick('bot')).toBe(false);
    expect(isCountedClick('apple_proxy')).toBe(false);
    expect(isCountedClick('human')).toBe(true);
  });

  it('SPEC-6-05-A9: an image block without alt text cannot be saved', () => {
    const blocks = [{ type: 'image', src: 'https://acme.example/a.png' }, { type: 'footer' }];
    const r = parseTemplateBlocks('marketing', blocks);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.problems[0]).toMatchObject({
      code: 'image_alt_required',
      message: 'Add a description of this image'
    });
    const ok = parseTemplateBlocks('marketing', [
      {
        type: 'image',
        src: 'https://acme.example/a.png',
        alt: 'Our crew on a roof'
      },
      { type: 'footer' }
    ]);
    expect(ok.ok).toBe(true);
    // a plain http image is refused (mixed content in mail clients)
    expect(
      parseTemplateBlocks('marketing', [
        { type: 'image', src: 'http://acme.example/a.png', alt: 'x' },
        { type: 'footer' }
      ]).ok
    ).toBe(false);
  });

  it('SPEC-6-05: the contrast checker warns on a button below 4.5:1', () => {
    expect(
      contrastWarnings([
        {
          type: 'button',
          text: 'Go',
          url: 'https://a.example',
          color: '#ffff00',
          textColor: '#ffffff'
        },
        {
          type: 'button',
          text: 'Go',
          url: 'https://a.example',
          color: '#1f4fd8',
          textColor: '#ffffff'
        },
        { type: 'footer' }
      ])
    ).toEqual([0]);
  });

  it('SPEC-6-05-A11: the three starter layouts match their approved HTML at 600px', async () => {
    expect(STARTERS.map((s) => s.key)).toEqual(['announcement', 'offer', 'review_request']);
    for (const s of STARTERS) {
      expect(parseTemplateBlocks('marketing', s.blocks).ok, s.key).toBe(true);
      const r = renderTemplate({
        kind: 'marketing',
        subject: s.subject,
        preheader: s.preheader,
        blocks: s.blocks,
        merge: { first_name: 'Sam', business_name: 'Acme Roofing' },
        footer
      });
      expect(r.html).toContain('width="600"');
      expect(r.html).toContain('max-width:600px');
      expect(r.html).toContain('@media (max-width:620px)');
      expect(Buffer.byteLength(r.html)).toBeLessThan(100_000);
      await expect(r.html).toMatchFileSnapshot(`./__snapshots__/email-starters/${s.key}.html`);
      await expect(r.text).toMatchFileSnapshot(`./__snapshots__/email-starters/${s.key}.txt`);
    }
  });
});

const result = (over: Partial<EmailStepResult>): EmailStepResult => ({
  decision: 'denied',
  ruleCode: null,
  ruleVersion: 'v',
  reasonText: null,
  retryAt: null,
  status: 'blocked',
  messageId: null,
  replayed: false,
  ...over
});

describe('SPEC-6-03 step outcome', () => {
  it('SPEC-6-03-A5: a quiet-hours deny reschedules the step to retryAt', () => {
    const at = '2026-12-18T15:00:00.000Z';
    expect(stepOutcome(result({ ruleCode: 'quiet_hours', retryAt: at }))).toEqual({
      kind: 'retry',
      at: new Date(at)
    });
  });

  it('SPEC-6-03: permanent contact denies cancel the run; other denies fail it; a send advances', () => {
    expect(stepOutcome(result({ ruleCode: 'email_suppressed' }))).toEqual({
      kind: 'cancel',
      reason: 'email_suppressed'
    });
    expect(stepOutcome(result({ ruleCode: 'no_consent' }))).toEqual({
      kind: 'cancel',
      reason: 'no_consent'
    });
    expect(stepOutcome(result({ ruleCode: 'outbound_disabled' }))).toEqual({
      kind: 'fail',
      reason: 'email_blocked:outbound_disabled'
    });
    expect(
      stepOutcome(result({ decision: 'allowed', status: 'sent', messageId: MESSAGE }))
    ).toEqual({ kind: 'advance' });
  });
});
