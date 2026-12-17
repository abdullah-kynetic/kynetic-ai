import { describe, expect, it } from 'vitest';
import {
  TWILIO_INBOUND_PATH,
  TWILIO_STATUS_PATH,
  twilioSignature,
  verifyTwilioForm
} from '@/server/adapters/sms/twilio';
import { verifyUnverifiedPost } from '@/server/messaging/twilio-events';

// SPEC-1-04-A5: with client subaccounts, Twilio signs with the client's own auth token. These are
// synthetic tokens, not real ones.
const BASE = 'https://portal.example.test';
const MASTER_TOKEN = 'master-token-synthetic-000000000';
const CLIENT_TOKEN = 'client-token-synthetic-111111111';
const CLIENT_ACCOUNT = `AC${'1'.repeat(32)}`;

function post(path: string, fields: Record<string, string>, token: string) {
  const form = new URLSearchParams({ AccountSid: CLIENT_ACCOUNT, ...fields });
  return {
    rawBody: form.toString(),
    signature: twilioSignature(token, new URL(path, BASE).toString(), form)
  };
}

describe('SPEC-1-04-A5 per-client Twilio signatures', () => {
  const inboundFields = {
    MessageSid: 'SM-A5',
    From: '+15555550142',
    To: '+15555550111',
    Body: 'hi'
  };

  it('SPEC-1-04-A5 a wrong token fails and the client token passes', () => {
    const p = post(TWILIO_INBOUND_PATH, inboundFields, CLIENT_TOKEN);
    expect(
      verifyTwilioForm(MASTER_TOKEN, BASE, TWILIO_INBOUND_PATH, p.rawBody, p.signature)
    ).toBeNull();
    expect(
      verifyTwilioForm(CLIENT_TOKEN, BASE, TWILIO_INBOUND_PATH, p.rawBody, p.signature)?.get('Body')
    ).toBe('hi');
  });

  it('SPEC-1-04-A5 an unverified inbound is accepted only with the client token', () => {
    const p = post(TWILIO_INBOUND_PATH, inboundFields, CLIENT_TOKEN);
    const unverified = { kind: 'unverified' as const, route: 'inbound' as const, ...p };
    expect(verifyUnverifiedPost(unverified, MASTER_TOKEN, BASE)).toBeNull();
    expect(verifyUnverifiedPost(unverified, CLIENT_TOKEN, BASE)).toMatchObject({
      kind: 'inbound',
      event: { providerId: 'SM-A5', fromE164: '+15555550142', toE164: '+15555550111', body: 'hi' }
    });
  });

  it('SPEC-1-04-A5 a changed body or a post for the other route fails', () => {
    const p = post(TWILIO_INBOUND_PATH, inboundFields, CLIENT_TOKEN);
    const tampered = { ...p, rawBody: p.rawBody.replace('Body=hi', 'Body=STOP') };
    expect(
      verifyUnverifiedPost(
        { kind: 'unverified', route: 'inbound', ...tampered },
        CLIENT_TOKEN,
        BASE
      )
    ).toBeNull();
    // Signed for the inbound path, replayed at the status path.
    expect(
      verifyUnverifiedPost({ kind: 'unverified', route: 'status', ...p }, CLIENT_TOKEN, BASE)
    ).toBeNull();
  });

  it('SPEC-1-04-A5 a status callback signed by the client token is accepted', () => {
    const p = post(
      TWILIO_STATUS_PATH,
      { MessageSid: 'SM-A5S', MessageStatus: 'delivered', From: '+15555550111' },
      CLIENT_TOKEN
    );
    expect(
      verifyUnverifiedPost({ kind: 'unverified', route: 'status', ...p }, CLIENT_TOKEN, BASE)
    ).toMatchObject({ kind: 'status', event: { providerId: 'SM-A5S', status: 'delivered' } });
  });
});
