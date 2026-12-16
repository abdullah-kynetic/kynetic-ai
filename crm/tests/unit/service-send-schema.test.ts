import { describe, expect, it } from 'vitest';
import { serviceSendSchema } from '@/server/service-api/messages-send';

const ok = {
  contactId: '11111111-1111-4111-8111-111111111111',
  channel: 'sms',
  body: 'Hi',
  module: 'quote_followup',
  purpose: 'quote_followup',
  recipe: 'quote_followup'
};
// SPEC-4-S1-01-A5
describe('service send schema', () => {
  it('accepts a valid sms and defaults dryRun to false', () => {
    const r = serviceSendSchema.safeParse(ok);
    expect(r.success && r.data.dryRun).toBe(false);
  });
  it.each([
    ['crm module', { ...ok, module: 'crm' }],
    ['alex_core module', { ...ok, module: 'alex_core' }],
    ['replyToInbound', { ...ok, replyToInbound: true }],
    ['unknown field', { ...ok, force: true }],
    ['oversize sms', { ...ok, body: 'x'.repeat(1001) }],
    ['email without subject', { ...ok, channel: 'email' }],
    ['oversize email', { ...ok, channel: 'email', subject: 's', body: 'x'.repeat(5001) }],
    ['bad channel', { ...ok, channel: 'call' }]
  ])('rejects %s', (_n, input) => {
    expect(serviceSendSchema.safeParse(input).success).toBe(false);
  });
});
