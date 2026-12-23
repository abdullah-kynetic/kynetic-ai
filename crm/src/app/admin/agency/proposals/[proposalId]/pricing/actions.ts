'use server';
import { headers } from 'next/headers';
import { forbidden, redirect } from 'next/navigation';
import { decideAdminAccess } from '@/server/admin';
import { AppError } from '@/server/errors';
import { recordCatalogOverrides } from '@/server/proposals/catalog-quote-service';
import { isViewingAs } from '../../../../view-as-guard';
import { readQuoteForm } from './quote-params';

export async function recordOverridesAction(form: FormData) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok' || access.role !== 'admin') forbidden();
  if (await isViewingAs(access.user)) forbidden();
  const proposalId = String(form.get('proposalId') ?? '');
  const dealId = String(form.get('dealId') ?? '');
  const back = `/admin/sales/proposals/${proposalId}/pricing`;
  const params = new URLSearchParams();
  for (const [k, v] of form.entries())
    if (k !== 'proposalId' && k !== 'dealId' && typeof v === 'string') params.append(k, v);
  let outcome = 'error=overrides';
  try {
    const r = await recordCatalogOverrides(
      { id: access.user.id, kyneticRole: access.role },
      readQuoteForm(params, { dealId })
    );
    outcome = `recorded=${r.audited}`;
  } catch (error) {
    if (!(error instanceof AppError)) console.error('Recording price overrides failed');
  }
  redirect(`${back}?${params.toString()}&${outcome}`);
}
