import type { WebhookHeaders } from '../voice/types';

export type SendEmailInput = {
  tenantId: string;
  to: string;
  fromName: string;
  fromAddress: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
  /** SPEC-6-04: List-Unsubscribe and List-Unsubscribe-Post for marketing mail. */
  headers?: Record<string, string>;
  /** SPEC-6-02: provider tags (ASCII letters, digits, underscore, dash; up to 256 chars). */
  tags?: { name: string; value: string }[];
};

export type VerifiedEmailEvent = {
  providerId: string;
  kind: 'delivered' | 'bounced' | 'complained';
  address: string;
  /** Resend bounce.type (Permanent or Temporary) on bounced events; absent otherwise (SPEC-6-04). */
  bounceType?: string;
};

/** SPEC-6-01. One DNS record Resend asks the tenant to add. No secrets. */
export type DomainRecord = {
  type: string;
  name: string;
  value: string;
  priority?: number;
  status: string;
};
export type ProviderDomainStatus = 'pending' | 'verifying' | 'verified' | 'failed';
export type ProviderDomain = {
  id: string;
  status: ProviderDomainStatus;
  records: DomainRecord[];
};

export interface EmailProvider {
  readonly id: 'resend';
  send(i: SendEmailInput): Promise<{ providerId: string }>;
  parseWebhook(headers: WebhookHeaders, rawBody: string): VerifiedEmailEvent;
  // SPEC-6-01 domain management.
  createDomain(name: string): Promise<ProviderDomain>;
  getDomain(id: string): Promise<ProviderDomain>;
  verifyDomain(id: string): Promise<ProviderDomain>;
  deleteDomain(id: string): Promise<void>;
}
