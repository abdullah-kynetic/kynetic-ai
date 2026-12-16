import { AppError, errorResponse, RateLimitedError, ValidationError } from '@/server/errors';
import { moduleDisabledResponse, ModuleDisabledError } from '@/server/modules';
import { sendServiceMessage, serviceSendSchema } from '@/server/service-api';
import {
  auditService,
  idempotentResponse,
  runIdempotent,
  withServiceAuth
} from '@/server/service-auth';
import { consumeRateLimit, RATE_LIMITS } from '@/server/security/rate-limit';
import { getDb } from '@/server/db/client';
import { parseInput } from '@/server/validation';

export const dynamic = 'force-dynamic';

// SPEC-4-S1-01. The single door for an automation to send a text or an email. The business answer
// (allowed or denied, with the rule code) is data in a 200; HTTP status is for protocol errors.
// Requires an Idempotency-Key header. Client tokens only: the admin key gets 403.
export const POST = withServiceAuth(
  async (request, svc) => {
    try {
      if (!svc.tokenId) {
        return errorResponse(
          new AppError('FORBIDDEN', { message: 'The admin key cannot send messages.' })
        );
      }
      const limit = await consumeRateLimit(getDb(), RATE_LIMITS.serviceSend, svc.tenantId);
      if (!limit.allowed) return errorResponse(new RateLimitedError(limit.retryAfterSeconds));
      const raw = await request.text();
      if (raw.length > 20_000) throw new ValidationError({ '': ['too_big'] });
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        throw new ValidationError({ '': ['invalid_json'] });
      }
      const input = parseInput(serviceSendSchema, json);
      const result = await runIdempotent(svc, request, raw, async (tx) => {
        const data = await sendServiceMessage(tx, svc, input);
        // Never log the message body: ids and the decision only.
        await auditService(tx, svc, {
          action: input.dryRun ? 'service.message_dry_run' : 'service.message_send',
          entity: 'message',
          entityId: data.messageId ?? undefined,
          after: {
            route: 'POST /api/service/messages/send',
            contactId: input.contactId,
            channel: input.channel,
            recipe: input.recipe,
            decision: data.decision,
            reason: data.reason
          }
        });
        return { status: 200, body: { ok: true, data } };
      });
      const body = result.body as { ok: true; data: Record<string, unknown> };
      return idempotentResponse({
        ...result,
        body: { ...body, data: { ...body.data, replayed: result.replayed } }
      });
    } catch (error) {
      if (error instanceof ModuleDisabledError) return moduleDisabledResponse(error);
      return errorResponse(error);
    }
  },
  { requiredScope: 'messages:send' }
);
