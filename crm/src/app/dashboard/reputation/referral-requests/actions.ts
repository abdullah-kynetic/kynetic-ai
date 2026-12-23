'use server';

import { AppError, errorBody, toErrorResult, type ErrorBody } from '@/server/errors';
import { ModuleDisabledError } from '@/server/modules';
import {
  markHappyClient,
  queueReferralRequests,
  saveReferralSettings,
  unmarkHappyClient,
  type QueueOutcome,
  type ReferralSettings
} from '@/server/referral-requests';
import { loadShellContext } from '@/server/shell';
import { revalidatePath } from 'next/cache';
import { cookies, headers } from 'next/headers';

export type RrResult<T = object> = ({ ok: true } & T) | ErrorBody;

async function context() {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  if (!shell) throw new AppError('UNAUTHENTICATED');
  if (!shell.tenant) throw new AppError('FORBIDDEN');
  return { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role };
}

async function guarded<T extends object>(fn: () => Promise<T>): Promise<RrResult<T>> {
  try {
    const out = await fn();
    revalidatePath('/dashboard/reputation/referral-requests');
    return { ok: true as const, ...out };
  } catch (err) {
    if (err instanceof ModuleDisabledError) return errorBody('MODULE_DISABLED');
    return toErrorResult(err).body;
  }
}

export async function markHappyAction(contactId: string, note: string) {
  return guarded(async () => {
    await markHappyClient(await context(), { contactId, note });
    return {};
  });
}

export async function unmarkHappyAction(contactId: string) {
  return guarded(async () => unmarkHappyClient(await context(), { contactId }));
}

export async function askAction(contactIds: string[]) {
  return guarded(async () => ({
    outcomes: (await queueReferralRequests(await context(), { contactIds })) as QueueOutcome[]
  }));
}

export async function saveSettingsAction(input: ReferralSettings) {
  return guarded(async () => {
    await saveReferralSettings(await context(), input);
    return {};
  });
}
