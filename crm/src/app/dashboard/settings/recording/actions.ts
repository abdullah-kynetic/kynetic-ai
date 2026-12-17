'use server';

import { saveRecordingPolicy, type RecordingPolicyInput } from '@/server/calls/recording-policy';
import { stageScope } from '@/server/deals';
import { toErrorResult } from '@/server/errors';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';

export type SaveRecordingResult =
  | { ok: true; version: string; changed: boolean }
  | { ok: false; message: string };

/** SPEC-1-10. Saves the policy and, when anything changed, a dated history row and an audit row. */
export async function saveRecordingPolicyAction(
  input: RecordingPolicyInput
): Promise<SaveRecordingResult> {
  try {
    const { ctx } = await stageScope(await headers());
    const r = await saveRecordingPolicy(ctx, input);
    if (!r.ok) return { ok: false, message: r.error };
    revalidatePath('/dashboard/settings/recording');
    return { ok: true, version: r.version, changed: r.changed };
  } catch (e) {
    return { ok: false, message: toErrorResult(e).body.error.message };
  }
}
