'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { stageScope } from '@/server/deals';
import {
  approveAutomationEdit,
  proposeAutomationEdit,
  rejectAutomationEdit,
  setAutomationEnabled
} from '@/server/automations';
import { isRecipeKey } from '@/server/automations/recipe-registry';
import {
  readRecipeForm,
  saveRecipeSettingsFromPortal
} from '@/server/automations/recipe-settings-screen';
import { AppError, ValidationError } from '@/server/errors';
import { redirect } from 'next/navigation';

export async function toggleAutomation(key: string, enabled: boolean) {
  const { ctx, actor } = await stageScope(await headers());
  await setAutomationEnabled(ctx, actor, key as never, enabled, {
    keys: new Set(['platform', 'alex_core', 'crm']),
    crmLevel: 'full'
  });
  revalidatePath('/dashboard/settings/automations');
}

function readSteps(form: FormData) {
  const steps: { channel: 'sms'; delayMinutes: number; body: string }[] = [];
  for (let i = 1; i <= 6; i++) {
    const body = String(form.get(`body_${i}`) ?? '').trim();
    if (!body) continue;
    const hours = Number(form.get(`delay_hours_${i}`) ?? 0);
    steps.push({
      channel: 'sms',
      delayMinutes: Math.round((Number.isFinite(hours) ? hours : 0) * 60),
      body
    });
  }
  return steps;
}

export async function proposeEdit(key: string, form: FormData) {
  const { ctx, actor } = await stageScope(await headers());
  await proposeAutomationEdit(ctx, actor, key, readSteps(form));
  revalidatePath('/dashboard/settings/automations');
}

export async function decideEdit(versionId: string, approve: boolean) {
  const { ctx, actor } = await stageScope(await headers());
  if (approve) await approveAutomationEdit(ctx, actor, versionId);
  else await rejectAutomationEdit(ctx, actor, versionId);
  revalidatePath('/dashboard/settings/automations');
}

/** T4-A2 (SPEC-4-S1-03 section 10): save one recipe's settings with the version the form was built from. */
export async function saveRecipeSettings(key: string, ifMatchVersion: number, form: FormData) {
  const { ctx, actor } = await stageScope(await headers());
  const back = '/dashboard/settings/automations';
  let result = 'saved';
  try {
    if (!isRecipeKey(key)) throw new AppError('NOT_FOUND');
    await saveRecipeSettingsFromPortal(ctx, actor, key, {
      settings: readRecipeForm(key, form),
      ifMatchVersion
    });
  } catch (error) {
    if (error instanceof ValidationError) result = 'invalid';
    else if (error instanceof AppError && error.code === 'CONFLICT') result = 'conflict';
    else if (error instanceof AppError && error.code === 'FORBIDDEN') result = 'forbidden';
    else result = 'failed';
  }
  revalidatePath(back);
  redirect(`${back}?recipe=${encodeURIComponent(key)}&result=${result}#recipe-${key}`);
}
