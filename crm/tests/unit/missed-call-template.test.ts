import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MISSED_CALL_BODY,
  fillMissedCallBody,
  validateMissedCallBody
} from '@/server/missed-call/template';

describe('SPEC-1-08-A7 missed-call text template', () => {
  it('SPEC-1-08-A7: the default text is valid and fills its tokens', () => {
    expect(validateMissedCallBody(DEFAULT_MISSED_CALL_BODY)).toEqual({
      ok: true,
      body: DEFAULT_MISSED_CALL_BODY
    });
    expect(
      fillMissedCallBody('Hi from {business}. Call {callback_number}.', {
        business: 'Acme Roofing',
        callbackNumber: '(555) 010-0100'
      })
    ).toBe('Hi from Acme Roofing. Call (555) 010-0100.');
  });
  it('SPEC-1-08-A7: rejects a text with no business name, a link, an unknown token or too many characters', () => {
    expect(validateMissedCallBody('Sorry we missed you.').ok).toBe(false);
    expect(validateMissedCallBody('Sorry from {business}. See https://x.test').ok).toBe(false);
    expect(validateMissedCallBody('Sorry from {business}. Visit acme.com').ok).toBe(false);
    expect(validateMissedCallBody('Hi {business} {name}').ok).toBe(false);
    expect(validateMissedCallBody(`{business} ${'x'.repeat(320)}`).ok).toBe(false);
    expect(validateMissedCallBody('   ').ok).toBe(false);
  });
});
