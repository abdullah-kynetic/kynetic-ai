import { ProviderError } from '../errors';
import { verifyFakeSignature } from '../fake-signature';
import type { WebhookHeaders } from '../voice/types';
import { isHelpKeyword, isStartKeyword, isStopKeyword } from './keywords';
import type {
  A2pProviderStatus,
  A2pStatus,
  A2pSubmission,
  NumberCandidate,
  SmsAccountProvider,
  SubaccountStatus,
  SendSmsInput,
  SmsProvider,
  VerifiedInboundSms,
  VerifiedSmsStatus
} from './types';

export class FakeSmsProvider implements SmsProvider {
  readonly id = 'twilio' as const;
  readonly sent: SendSmsInput[] = [];
  a2p: A2pStatus = 'none';
  /** Test control: provider-side status by message id, read by getMessageStatus. */
  readonly statuses = new Map<
    string,
    { status: VerifiedSmsStatus['status']; errorCode?: string }
  >();
  private readonly byKey = new Map<string, string>();

  async send(i: SendSmsInput) {
    if (!/^\+[1-9]\d{6,14}$/.test(i.toE164)) {
      throw new ProviderError('permanent', 'invalid_number', 'Destination is not E.164');
    }
    const existing = this.byKey.get(i.idempotencyKey);
    if (existing) return { providerId: existing };
    const providerId = `fake_sms_${this.byKey.size + 1}`;
    this.byKey.set(i.idempotencyKey, providerId);
    this.sent.push(i);
    return { providerId };
  }

  parseStatusCallback(headers: WebhookHeaders, rawBody: string): VerifiedSmsStatus {
    verifyFakeSignature(headers);
    return JSON.parse(rawBody) as VerifiedSmsStatus;
  }

  parseInbound(headers: WebhookHeaders, rawBody: string): VerifiedInboundSms {
    verifyFakeSignature(headers);
    const raw = JSON.parse(rawBody) as Omit<VerifiedInboundSms, 'isStop' | 'isHelp' | 'isStart'>;
    return {
      ...raw,
      isStop: isStopKeyword(raw.body),
      isHelp: isHelpKeyword(raw.body),
      isStart: isStartKeyword(raw.body),
      numMedia: raw.numMedia ?? 0
    };
  }

  async getMessageStatus(providerId: string) {
    return this.statuses.get(providerId) ?? null;
  }

  async getA2pStatus() {
    return this.a2p;
  }
}

const hex = (n: number) => n.toString(16).padStart(32, '0');

/** Stub account provider: no network. `failAfterCreate` simulates a crash before our store. */
export class FakeSmsAccountProvider implements SmsAccountProvider {
  readonly accounts = new Map<
    string,
    { friendlyName: string; authToken: string; status: SubaccountStatus }
  >();
  readonly bought: { accountSid: string; e164: string; providerSid: string }[] = [];
  readonly released: string[] = [];
  noInventory = false;
  a2pResult: A2pProviderStatus = { status: 'pending' };
  private seq = 0;

  async createSubaccount(i: { friendlyName: string }) {
    this.seq += 1;
    const accountSid = `AC${hex(this.seq)}`;
    const authToken = `fake_token_${this.seq}`;
    this.accounts.set(accountSid, { friendlyName: i.friendlyName, authToken, status: 'active' });
    return { accountSid, authToken };
  }
  async findSubaccountByFriendlyName(friendlyName: string) {
    for (const [accountSid, a] of this.accounts) {
      if (a.friendlyName === friendlyName) return { accountSid, authToken: a.authToken };
    }
    return null;
  }
  async setSubaccountStatus(accountSid: string, status: SubaccountStatus) {
    const a = this.accounts.get(accountSid);
    if (!a) throw new ProviderError('permanent', 'unknown_account', 'No such subaccount');
    a.status = status;
  }
  async searchLocalNumbers(i: { areaCode?: string; limit?: number }): Promise<NumberCandidate[]> {
    if (this.noInventory) return [];
    const area = i.areaCode ?? '555';
    return Array.from({ length: i.limit ?? 3 }, (_, k) => ({
      e164: `+1${area}555${String(1000 + k).padStart(4, '0')}`,
      capabilities: { sms: true, mms: false, voice: false }
    }));
  }
  async buyNumber(i: { accountSid: string; e164: string }) {
    const providerSid = `PN${hex(this.bought.length + 1)}`;
    this.bought.push({ accountSid: i.accountSid, e164: i.e164, providerSid });
    return { providerSid, monthlyCostCents: 115, purchaseCostCents: 0 };
  }
  async releaseNumber(i: { providerSid: string }) {
    this.released.push(i.providerSid);
  }
  async submitA2p(_i: { accountSid: string; submission: A2pSubmission }) {
    return { status: 'submitted' as const, sids: { campaignSid: `QE${hex(1)}` } };
  }
  async getRegistrationStatus() {
    return this.a2pResult;
  }
  async getMessageCost() {
    return { segments: 1, priceMicros: 8300, unit: 'USD' };
  }
}
