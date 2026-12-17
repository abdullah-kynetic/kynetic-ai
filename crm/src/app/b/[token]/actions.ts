'use server';

import { getDb } from '@/server/db/client';
import { AppError } from '@/server/errors';
import { applyLinkAction, linkSlots, rescheduleByLink } from '@/server/appointments';
import { hashToken } from '@/server/appointments/booking-links';
import { consumeRateLimit, type RateLimitRule } from '@/server/security/rate-limit';
import { describeSlot } from '@/components/booking/slots';
import type { ManageResult, SlotsResult } from '@/components/booking/manage-view';

// SPEC-2-03 manage link writes. The origin check runs in proxy.ts for every POST, server actions
// included. Each token gets 10 changes an hour; the raw token never reaches a log or a key.
const LINK_ACTION_RULE: RateLimitRule = {
  name: 'booking_link_action',
  limit: 10,
  windowSeconds: 3600
};
const TOKEN = /^[A-Za-z0-9_-]{20,100}$/;

async function allowed(token: string) {
  const hit = await consumeRateLimit(getDb(), LINK_ACTION_RULE, hashToken(token));
  return hit.allowed;
}

function failure(e: unknown): ManageResult {
  if (e instanceof AppError) {
    if (e.code === 'NOT_FOUND') return { state: 'invalid' };
    if (e.code === 'CONFLICT' && e.message === 'slot_taken') return { state: 'slot_taken' };
  }
  return { state: 'error' };
}

export async function cancelByLinkAction(token: string): Promise<ManageResult> {
  if (!TOKEN.test(token)) return { state: 'invalid' };
  if (!(await allowed(token))) return { state: 'rate_limited' };
  try {
    const view = await applyLinkAction(token, 'cancel');
    return { state: 'cancelled', businessName: view.businessName };
  } catch (e) {
    return failure(e);
  }
}

export async function rescheduleByLinkAction(
  token: string,
  startsAtIso: string
): Promise<ManageResult> {
  if (!TOKEN.test(token)) return { state: 'invalid' };
  const startsAt = new Date(startsAtIso);
  if (Number.isNaN(startsAt.getTime())) return { state: 'error' };
  if (!(await allowed(token))) return { state: 'rate_limited' };
  try {
    const view = await rescheduleByLink(token, startsAt);
    return { state: 'moved', when: describeSlot(view.startsAt, view.timezone) };
  } catch (e) {
    return failure(e);
  }
}

/** Read-only: the open times the customer can move to. */
export async function linkSlotsAction(token: string): Promise<SlotsResult> {
  if (!TOKEN.test(token)) return { ok: false };
  try {
    return { ok: true, slots: await linkSlots(token) };
  } catch {
    return { ok: false };
  }
}
