'use server';

import { revalidatePath } from 'next/cache';
import { AppError } from '@/server/errors';
import {
  importOutreachCsv,
  markTouch,
  setMetroActiveBatches,
  setOwnerStatus,
  type ImportResult
} from '@/server/outreach';
import { agencyCaller } from '../../agency/caller';

type Result = { ok: true } | { ok: false; message: string };
const fail = (e: unknown): Result => ({
  ok: false,
  message: e instanceof AppError ? e.message : 'That did not work. Try again.'
});

export async function markTouchAction(
  touchId: string,
  action: 'done' | 'skipped',
  outcome: string
): Promise<Result> {
  try {
    await markTouch(await agencyCaller(), { touchId, action, outcome });
    revalidatePath('/admin/prospecting/outreach');
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function setOwnerStatusAction(ownerId: string, status: string): Promise<Result> {
  try {
    await setOwnerStatus(await agencyCaller(), { ownerId, status });
    revalidatePath('/admin/prospecting/outreach');
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function openNextBatchAction(metroId: string, activeBatches: number): Promise<Result> {
  try {
    await setMetroActiveBatches(await agencyCaller(), { metroId, activeBatches });
    revalidatePath('/admin/prospecting/outreach');
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function importCsvAction(
  csv: string,
  startDate: string,
  dryRun: boolean
): Promise<{ ok: true; result: ImportResult } | { ok: false; message: string }> {
  try {
    const result = await importOutreachCsv(await agencyCaller(), { csv, startDate, dryRun });
    if (!dryRun) revalidatePath('/admin/prospecting/outreach');
    return { ok: true, result };
  } catch (e) {
    return fail(e) as { ok: false; message: string };
  }
}
