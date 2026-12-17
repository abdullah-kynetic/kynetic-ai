import { describe, expect, it } from 'vitest';
import { sendServiceMessage } from '@/server/service-api/messages-send';
import type { Tx } from '@/server/db/client';

// SPEC-4-S1-01-A10: the owner admin key cannot send (client tokens only). The refusal happens before
// any database access, so no transaction is needed.
describe('admin key cannot send', () => {
  it('SPEC-4-S1-01-A10: is FORBIDDEN for an admin-key context', async () => {
    await expect(
      sendServiceMessage(
        {} as Tx,
        { tenantId: 't', tokenId: null, adminKeyId: 'k', scopes: ['messages:send'] },
        {
          contactId: '11111111-1111-4111-8111-111111111111',
          channel: 'sms',
          body: 'hi',
          module: 'quote_followup',
          purpose: 'p',
          recipe: 'r',
          dryRun: false
        }
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
