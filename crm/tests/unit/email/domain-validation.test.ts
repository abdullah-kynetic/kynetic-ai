import { describe, expect, it } from 'vitest';
import { validateSender, validateSendingDomain } from '@/server/email';

describe('SPEC-6-01 domain rules', () => {
  it('SPEC-6-01-A4 a free-mail domain, an IP and a typo are refused', () => {
    expect(validateSendingDomain('gmail.com').ok).toBe(false);
    expect(validateSendingDomain('mail.gmail.com').ok).toBe(false);
    expect(validateSendingDomain('10.0.0.1').ok).toBe(false);
    expect(validateSendingDomain('not a domain').ok).toBe(false);
    expect(validateSendingDomain('localhost').ok).toBe(false);
    expect(validateSendingDomain(' Mail.AcmeRoofing.com. ')).toEqual({
      ok: true,
      domain: 'mail.acmeroofing.com'
    });
  });

  it('SPEC-6-01-A7 a marketing sender cannot be saved without a business address', () => {
    expect(validateSender({ stream: 'marketing', localPart: 'hello' }).ok).toBe(false);
    expect(
      validateSender({ stream: 'marketing', localPart: 'hello', businessAddress: ' ' }).ok
    ).toBe(false);
    expect(
      validateSender({ stream: 'marketing', localPart: 'hello', businessAddress: '1 Main St' }).ok
    ).toBe(true);
    expect(validateSender({ stream: 'system', localPart: 'hello' }).ok).toBe(true);
    expect(validateSender({ stream: 'system', localPart: 'Bad Name' }).ok).toBe(false);
  });
});
