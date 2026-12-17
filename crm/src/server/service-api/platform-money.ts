import { z } from 'zod';
import { createBillingPlanDraft } from '../billing/kynetic-billing';
import { replayMoneyWebhook } from '../billing/money-webhooks';
import { AppError } from '../errors';
import type { PlatformService } from '../service-auth/platform';
import { parseInput, uuidSchema } from '../validation';

// Phase 3 money for the service API. Owner's admin key only. Drafting a plan and replaying a stored money
// webhook are the only money writes here; starting billing, amounts and suspension stay with an admin's
// own session in the portal (SPEC-3-02 section 5).

const replaySchema = z.strictObject({
  reason: z.string().trim().min(3).max(500),
  force: z.boolean().optional()
});

export async function createServiceBillingPlanDraft(plat: PlatformService, body: unknown) {
  const { plan, created } = await createBillingPlanDraft(
    { userId: plat.userId, via: 'service' },
    body
  );
  return { created, plan };
}

/** 404 when the event is missing, is not a money event, or is processed and force was not set. */
export async function replayServiceMoneyWebhook(plat: PlatformService, id: string, body: unknown) {
  parseInput(uuidSchema, id);
  const input = parseInput(replaySchema, body);
  const result = await replayMoneyWebhook({
    webhookEventId: id,
    requestedBy: plat.userId,
    reason: input.reason,
    force: input.force
  });
  if (!result.replayed) throw new AppError('NOT_FOUND');
  return result;
}
