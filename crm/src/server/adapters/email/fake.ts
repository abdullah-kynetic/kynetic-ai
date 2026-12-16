import { ProviderError } from '../errors';
import { verifyFakeSignature } from '../fake-signature';
import type { WebhookHeaders } from '../voice/types';
import type { EmailProvider, ProviderDomain, SendEmailInput, VerifiedEmailEvent } from './types';

export class FakeEmailProvider implements EmailProvider {
  readonly id = 'resend' as const;
  readonly sent: SendEmailInput[] = [];
  private readonly byKey = new Map<string, string>();
  // SPEC-6-01: a fake domain flips to verified after `verifyAfterPolls` getDomain or verifyDomain calls.
  verifyAfterPolls = 1;
  /** Names whose DNS has been "removed": a later poll reports them failed. */
  readonly brokenDomains = new Set<string>();
  private readonly domains = new Map<string, { name: string; polls: number }>();

  async send(i: SendEmailInput) {
    if (!i.to.includes('@')) {
      throw new ProviderError('permanent', 'invalid_address', 'Recipient is not an email address');
    }
    const existing = this.byKey.get(i.idempotencyKey);
    if (existing) return { providerId: existing };
    const providerId = `fake_email_${this.byKey.size + 1}`;
    this.byKey.set(i.idempotencyKey, providerId);
    this.sent.push(i);
    return { providerId };
  }

  parseWebhook(headers: WebhookHeaders, rawBody: string): VerifiedEmailEvent {
    verifyFakeSignature(headers);
    return JSON.parse(rawBody) as VerifiedEmailEvent;
  }

  private view(id: string): ProviderDomain {
    const d = this.domains.get(id);
    if (!d) throw new ProviderError('permanent', 'not_found', 'Unknown domain');
    const broken = this.brokenDomains.has(d.name);
    const verified = !broken && d.polls >= this.verifyAfterPolls;
    const status = broken
      ? 'failed'
      : verified
        ? 'verified'
        : d.polls > 0
          ? 'verifying'
          : 'pending';
    const rec = verified ? 'verified' : 'not_started';
    return {
      id,
      status,
      records: [
        {
          type: 'MX',
          name: `send.${d.name}`,
          value: 'feedback-smtp.example.test',
          priority: 10,
          status: rec
        },
        {
          type: 'TXT',
          name: `send.${d.name}`,
          value: 'v=spf1 include:example.test ~all',
          status: rec
        },
        { type: 'TXT', name: `resend._domainkey.${d.name}`, value: 'p=FAKEKEY', status: rec }
      ]
    };
  }

  async createDomain(name: string): Promise<ProviderDomain> {
    const id = `fake_domain_${this.domains.size + 1}`;
    this.domains.set(id, { name, polls: 0 });
    return this.view(id);
  }

  async getDomain(id: string): Promise<ProviderDomain> {
    const d = this.domains.get(id);
    if (d) d.polls += 1;
    return this.view(id);
  }

  async verifyDomain(id: string): Promise<ProviderDomain> {
    return this.getDomain(id);
  }

  async deleteDomain(id: string): Promise<void> {
    this.domains.delete(id);
  }
}
