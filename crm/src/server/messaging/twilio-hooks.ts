import type { SmsProvider } from '../adapters/sms/types';
import { ProviderError } from '../adapters/errors';
import { ingestWebhook } from '../webhooks';
import { getEnv } from '../env';
import {
  TWILIO_SOURCE,
  type TwilioEventPayload,
  type UnverifiedTwilioPayload
} from './twilio-events';

// Route bodies for POST /api/hooks/twilio/status and /inbound (ARCHITECTURE section 5). The raw
// body is read before parsing; a bad signature stores nothing and answers 401 with no detail.

const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response/>';

type Deps = {
  provider: SmsProvider;
  /**
   * SPEC-1-04-A5: set when client subaccounts are on. A post the master token did not sign, that
   * names another Twilio account, is stored unverified for the worker to check with that client's
   * token (OQ-1-04-1 default). Without it, a bad signature is refused as before.
   */
  subaccounts?: { masterAccountSid: string | undefined };
};

/** The quarantine option from the environment: on only with real Twilio and subaccounts enabled. */
export function subaccountOption(provider: SmsProvider): Deps['subaccounts'] {
  const env = getEnv();
  return provider.id === 'twilio' && env.TWILIO_SUBACCOUNTS_ENABLED
    ? { masterAccountSid: env.TWILIO_ACCOUNT_SID }
    : undefined;
}

function unverifiedPost(
  route: 'status' | 'inbound',
  raw: string,
  headers: Record<string, string>,
  sub: NonNullable<Deps['subaccounts']>
): { externalId: string; payload: UnverifiedTwilioPayload } | null {
  const form = new URLSearchParams(raw);
  const account = form.get('AccountSid');
  const sid = form.get('MessageSid') ?? form.get('SmsSid');
  const signature = headers['x-twilio-signature'];
  if (!account || !/^AC[0-9a-fA-F]{32}$/.test(account) || account === sub.masterAccountSid)
    return null;
  if (!sid || !signature) return null;
  const state = route === 'status' ? `:${form.get('MessageStatus') ?? form.get('SmsStatus')}` : '';
  return {
    externalId: `unverified:${route}:${sid}${state}`,
    payload: { kind: 'unverified', route, rawBody: raw, signature }
  };
}

function headersOf(request: Request): Record<string, string> {
  return Object.fromEntries(request.headers.entries());
}

async function handle(
  request: Request,
  deps: Deps,
  route: 'status' | 'inbound',
  parse: (
    headers: Record<string, string>,
    raw: string
  ) => { externalId: string; payload: TwilioEventPayload }
): Promise<Response> {
  const raw = await request.text();
  const headers = headersOf(request);
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(headers, raw);
  } catch (e) {
    if (e instanceof ProviderError) {
      const held =
        e.code === 'bad_signature' && deps.subaccounts
          ? unverifiedPost(route, raw, headers, deps.subaccounts)
          : null;
      if (!held) return new Response(null, { status: e.code === 'bad_signature' ? 401 : 400 });
      parsed = held;
    } else throw e;
  }
  await ingestWebhook({
    source: TWILIO_SOURCE,
    externalId: parsed.externalId,
    payload: parsed.payload,
    verify: () => true
  });
  // A replay is also a 200 so Twilio stops retrying.
  return new Response(EMPTY_TWIML, { status: 200, headers: { 'Content-Type': 'text/xml' } });
}

export function handleTwilioStatus(request: Request, deps: Deps): Promise<Response> {
  return handle(request, deps, 'status', (h, raw) => {
    const event = deps.provider.parseStatusCallback(h, raw);
    return {
      externalId: `${event.providerId}:${event.status}`,
      payload: { kind: 'status', event }
    };
  });
}

export function handleTwilioInbound(request: Request, deps: Deps): Promise<Response> {
  return handle(request, deps, 'inbound', (h, raw) => {
    const event = deps.provider.parseInbound(h, raw);
    return { externalId: event.providerId, payload: { kind: 'inbound', event } };
  });
}
