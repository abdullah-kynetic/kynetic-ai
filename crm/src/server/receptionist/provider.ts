import { ProviderError } from '../adapters/errors';
import { verifyFakeSignature } from '../adapters/fake-signature';

// SPEC-S4-A2. The receptionist's voice provider is inbound only on purpose: the interface has one method,
// and it turns a verified provider webhook into what the caller said. There is no way to start a call from
// here. A real provider is a later step; until then only the stub exists.

export type InboundCall = {
  providerCallId: string;
  callerE164: string | null;
  startedAt: Date;
  /** What the caller said, in order. The provider has already turned speech into text. */
  callerTurns: string[];
};

export type WebhookHeaders = Record<string, string | undefined>;

export interface ReceptionistVoiceProvider {
  readonly id: 'stub';
  /** Verifies the signature; throws ProviderError on failure. */
  parseInboundCall(headers: WebhookHeaders, rawBody: string): InboundCall;
}

export class StubReceptionistProvider implements ReceptionistVoiceProvider {
  readonly id = 'stub' as const;

  parseInboundCall(headers: WebhookHeaders, rawBody: string): InboundCall {
    verifyFakeSignature(headers);
    let raw: unknown;
    try {
      raw = JSON.parse(rawBody);
    } catch {
      throw new ProviderError('permanent', 'bad_body', 'Body is not JSON');
    }
    const r = raw as {
      providerCallId?: unknown;
      callerE164?: unknown;
      startedAt?: unknown;
      callerTurns?: unknown;
    };
    if (
      typeof r.providerCallId !== 'string' ||
      !r.providerCallId ||
      typeof r.startedAt !== 'string' ||
      !Array.isArray(r.callerTurns) ||
      !r.callerTurns.every((t) => typeof t === 'string')
    ) {
      throw new ProviderError('permanent', 'bad_body', 'Inbound call body is not valid');
    }
    return {
      providerCallId: r.providerCallId,
      callerE164: typeof r.callerE164 === 'string' ? r.callerE164 : null,
      startedAt: new Date(r.startedAt),
      callerTurns: r.callerTurns as string[]
    };
  }
}

/** Only the stub exists. A real provider is a separate step that needs Abdullah's yes. */
export function getReceptionistProvider(): ReceptionistVoiceProvider {
  return new StubReceptionistProvider();
}
