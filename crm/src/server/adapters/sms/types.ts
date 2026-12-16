import type { WebhookHeaders } from '../voice/types';

export type SendSmsInput = {
  tenantId: string;
  toE164: string;
  fromE164: string;
  body: string;
  idempotencyKey: string;
};

export type VerifiedSmsStatus = {
  providerId: string;
  /** `sent` covers every non-final carrier state (queued, accepted, sending, sent). */
  status: 'sent' | 'delivered' | 'failed' | 'undelivered';
  errorCode?: string;
  /** Our number (from) and the contact's (to) on an outbound message; the tenant is mapped from ours. */
  fromE164?: string;
  toE164?: string;
  /** SPEC-1-05 */
  segments?: number;
};

export type VerifiedInboundSms = {
  providerId: string;
  fromE164: string;
  toE164: string;
  body: string;
  isStop: boolean;
  isHelp: boolean;
  /** SPEC-1-06: START / UNSTOP / YES. Optional so older callers and fixtures keep working. */
  isStart?: boolean;
  numMedia?: number;
  mediaUrls?: string[];
};

export type A2pStatus = 'none' | 'pending' | 'approved' | 'rejected';

export interface SmsProvider {
  readonly id: 'twilio';
  send(i: SendSmsInput): Promise<{ providerId: string }>;
  parseStatusCallback(headers: WebhookHeaders, rawBody: string): VerifiedSmsStatus;
  parseInbound(headers: WebhookHeaders, rawBody: string): VerifiedInboundSms;
  getA2pStatus?(tenantId: string): Promise<A2pStatus>;
  /** SPEC-1-05 A6: current provider status of one message, for the reconcile job. Null = unknown. */
  getMessageStatus?(providerId: string): Promise<{
    status: VerifiedSmsStatus['status'];
    errorCode?: string;
  } | null>;
}

// SPEC-1-01..1-03, 1-11. Account administration is not a contact message and does not pass the gate.
export type SubaccountStatus = 'active' | 'suspended' | 'closed';
export type NumberCandidate = {
  e164: string;
  capabilities: { sms: boolean; mms: boolean; voice: boolean };
};
export type A2pSubmission = {
  businessLegalName: string;
  website?: string;
  useCase: string;
  sampleMessages: string[];
  optInDescription: string;
};
export type A2pProviderStatus = {
  status: 'submitted' | 'pending' | 'approved' | 'rejected';
  rejectionCode?: string;
  sids?: { profileSid?: string; brandSid?: string; campaignSid?: string };
};

export interface SmsAccountProvider {
  createSubaccount(i: { friendlyName: string }): Promise<{ accountSid: string; authToken: string }>;
  /** Used to re-attach after a crash between the provider create and our store. */
  findSubaccountByFriendlyName(
    friendlyName: string
  ): Promise<{ accountSid: string; authToken: string } | null>;
  setSubaccountStatus(accountSid: string, status: SubaccountStatus): Promise<void>;
  searchLocalNumbers(i: { areaCode?: string; limit?: number }): Promise<NumberCandidate[]>;
  buyNumber(i: {
    accountSid: string;
    e164: string;
    smsUrl: string;
    statusCallbackUrl: string;
  }): Promise<{ providerSid: string; monthlyCostCents: number; purchaseCostCents: number }>;
  releaseNumber(i: { accountSid: string; providerSid: string }): Promise<void>;
  submitA2p(i: { accountSid: string; submission: A2pSubmission }): Promise<A2pProviderStatus>;
  getRegistrationStatus(i: {
    accountSid: string;
    campaignSid?: string;
  }): Promise<A2pProviderStatus>;
  getMessageCost?(
    providerId: string
  ): Promise<{ segments: number; priceMicros: number; unit: string } | null>;
}
