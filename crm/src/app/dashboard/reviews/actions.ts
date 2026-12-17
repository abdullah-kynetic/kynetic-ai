'use server';

import { AppError, errorBody, toErrorResult, type ErrorBody } from '@/server/errors';
import { ModuleDisabledError } from '@/server/modules';
import {
  requestReview,
  saveReviewProfile,
  sweepQueuedReviewRequests,
  type RequestReviewInput
} from '@/server/reviews';
import { withTenant } from '@/server/tenancy';
import { loadShellContext } from '@/server/shell';
import { revalidatePath } from 'next/cache';
import { cookies, headers } from 'next/headers';

export type ReviewActionResult = { ok: true } | ErrorBody;

async function context() {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  if (!shell) throw new AppError('UNAUTHENTICATED');
  if (!shell.tenant) throw new AppError('FORBIDDEN');
  return { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role };
}

/** Queue a review request. The service checks OPM, the contact and canContact; nothing is sent. */
export async function requestReviewAction(input: RequestReviewInput): Promise<ReviewActionResult> {
  try {
    await requestReview(await context(), input);
    revalidatePath('/dashboard/reviews');
    return { ok: true };
  } catch (err) {
    if (err instanceof ModuleDisabledError) return errorBody('MODULE_DISABLED');
    return toErrorResult(err).body;
  }
}

export type ReviewLinkResult = { ok: true; url: string } | { ok: false; message: string };

/**
 * SPEC-2-08 section 10 "Your Google review link". Owners only. Once a link is saved, review requests
 * that were waiting for one are queued again (they still pass the outbound gate when they send).
 */
export async function saveReviewLinkAction(googleReviewUrl: string): Promise<ReviewLinkResult> {
  try {
    const ctx = await context();
    if (ctx.role !== 'owner')
      return { ok: false, message: 'Ask an owner to change the review link.' };
    const saved = await withTenant(ctx, (tx) =>
      saveReviewProfile(tx, { googleReviewUrl: googleReviewUrl.trim() }, ctx.userId)
    );
    if (!saved.ok) return { ok: false, message: saved.error };
    await sweepQueuedReviewRequests(ctx.tenantId);
    revalidatePath('/dashboard/reviews');
    return { ok: true, url: saved.url };
  } catch (err) {
    return { ok: false, message: toErrorResult(err).body.error.message };
  }
}
