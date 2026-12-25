import { z } from 'zod';
import { ProviderError } from '../adapters/errors';
import { verifyFakeSignature } from '../adapters/fake-signature';
import type { WebhookHeaders } from '../adapters/voice/types';
import { E164 } from './config';

// A tracking-number call event, Twilio voice status-callback shaped (CallSid, From, To, CallStatus,
// CallDuration). Only a stub parser exists: PROVIDER_MODE=stub. A real Twilio parser is a later step that
// needs Abdullah's yes (it would verify X-Twilio-Signature and buy a number). Pure: no database, no clock.

export type LeadSiteCallStatus = 'answered' | 'missed';

export type LeadSiteCallEvent = {
  providerCallId: string;
  callerE164: string | null;
  trackingE164: string;
  startedAt: Date;
  durationS: number;
  status: LeadSiteCallStatus;
};

const body = z.strictObject({
  CallSid: z.string().trim().min(1).max(100),
  From: z.string().trim().regex(E164).nullable().optional(),
  To: z.string().trim().regex(E164),
  CallStatus: z.enum(['completed', 'no-answer', 'busy', 'failed', 'canceled', 'voicemail']),
  CallDuration: z.coerce.number().int().min(0).max(86_400).default(0),
  StartedAt: z.iso.datetime()
});

/**
 * Answered means a person talked: the call finished and lasted at least 10 seconds. Anything shorter, and
 * every no-answer, busy, failed, canceled or voicemail result, counts as missed.
 */
export function classifyCall(status: string, durationS: number): LeadSiteCallStatus {
  return status === 'completed' && durationS >= 10 ? 'answered' : 'missed';
}

export function parseLeadSiteCall(headers: WebhookHeaders, rawBody: string): LeadSiteCallEvent {
  verifyFakeSignature(headers);
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    throw new ProviderError('permanent', 'bad_body', 'Body is not JSON');
  }
  const r = body.safeParse(json);
  if (!r.success) throw new ProviderError('permanent', 'bad_body', 'Call event is not valid');
  const e = r.data;
  return {
    providerCallId: e.CallSid,
    callerE164: e.From ?? null,
    trackingE164: e.To,
    startedAt: new Date(e.StartedAt),
    durationS: e.CallDuration,
    status: classifyCall(e.CallStatus, e.CallDuration)
  };
}

/** Outcome stored on the portal's `calls` row. Missed uses `no_answer` so Missed Call Text Back picks it up. */
export function outcomeFor(status: LeadSiteCallStatus): 'no_answer' | 'other' {
  return status === 'missed' ? 'no_answer' : 'other';
}

/** Reverse of outcomeFor, for the report. `voicemail` is a missed call too. */
export function statusOfOutcome(outcome: string | null): LeadSiteCallStatus {
  return outcome === 'no_answer' || outcome === 'voicemail' ? 'missed' : 'answered';
}
