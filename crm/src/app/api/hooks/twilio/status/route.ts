import { getSmsProvider } from '@/server/messaging/provider';
import { handleTwilioStatus, subaccountOption } from '@/server/messaging/twilio-hooks';
import { RATE_LIMITS } from '@/server/security/rate-limit';
import { clientIp, withApi } from '@/server/security/with-api';

export const POST = withApi(
  (request) => {
    const provider = getSmsProvider();
    return handleTwilioStatus(request, { provider, subaccounts: subaccountOption(provider) });
  },
  {
    rateLimit: RATE_LIMITS.providerWebhookSource,
    rateLimitSubject: (request) => `twilio:${clientIp(request)}`
  }
);
