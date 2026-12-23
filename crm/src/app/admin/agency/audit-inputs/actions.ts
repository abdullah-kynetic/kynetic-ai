'use server';
import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { forbidden, redirect } from 'next/navigation';
import { decideAdminAccess } from '@/server/admin';
import { saveAuditInputs } from '@/server/agency/audit-inputs';
import { AppError } from '@/server/errors';
import { isViewingAs } from '../../view-as-guard';

async function caller() {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok' || access.role !== 'admin') forbidden();
  if (await isViewingAs(access.user)) forbidden();
  return { id: access.user.id, kyneticRole: access.role };
}

/** Blank stays blank so validation names the field; anything else is read as a number. */
const num = (form: FormData, key: string) => {
  const v = String(form.get(key) ?? '').trim();
  return v === '' ? undefined : Number(v);
};

export async function saveAuditInputsAction(form: FormData) {
  const actor = await caller();
  const dealId = String(form.get('dealId') ?? '') || undefined;
  const prospectId = String(form.get('prospectId') ?? '') || undefined;
  const back = `/admin/agency/audit-inputs?${dealId ? `dealId=${dealId}` : `prospectId=${prospectId}`}`;
  try {
    await saveAuditInputs(actor, {
      dealId,
      prospectId,
      newLeadsPerMonth: num(form, 'newLeadsPerMonth'),
      leadToJobRatePct: num(form, 'leadToJobRatePct'),
      missedCallsPerMonth: num(form, 'missedCallsPerMonth'),
      quotesPerMonth: num(form, 'quotesPerMonth'),
      quoteCloseRatePct: num(form, 'quoteCloseRatePct'),
      pastContacts: num(form, 'pastContacts'),
      avgJobRevenueDollars: num(form, 'avgJobRevenueDollars'),
      locations: num(form, 'locations'),
      founder: form.get('founder') === 'yes',
      note: String(form.get('note') ?? '')
    });
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    redirect(`${back}&error=invalid`);
  }
  revalidatePath('/admin/agency/audit-inputs');
  redirect(`${back}&saved=1`);
}
