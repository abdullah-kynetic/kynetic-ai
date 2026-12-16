'use server';

import { redirect } from 'next/navigation';
import { deleteView, saveView } from '@/server/data-viewer';
import { parseViewerParams, viewerHref } from './params';
import { resolveViewerCtx, type ViewerScope } from './context';

const scopeOf = (v: FormDataEntryValue | null): ViewerScope => (v === 'admin' ? 'admin' : 'client');
const text = (v: FormDataEntryValue | null) => (typeof v === 'string' ? v : '');

export async function saveViewAction(formData: FormData): Promise<void> {
  const scope = scopeOf(formData.get('scope'));
  const tenant = text(formData.get('tenant')) || undefined;
  const ctx = await resolveViewerCtx(scope, tenant);
  if (!ctx) redirect('/sign-in');
  const base = text(formData.get('base'));
  const params = Object.fromEntries(new URLSearchParams(text(formData.get('state'))).entries());
  const { input } = parseViewerParams(params);
  if (input) {
    const f = new URLSearchParams(text(formData.get('state'))).getAll('f');
    const { input: parsed } = parseViewerParams({ ...params, f });
    await saveView(ctx, input.table, text(formData.get('name')), {
      sort: parsed?.sort,
      dir: parsed?.dir,
      filters: parsed?.filters ?? [],
      q: parsed?.q,
      columns: parsed?.columns
    });
  }
  const back = base.startsWith('/') && !base.startsWith('//') ? base : '/dashboard/data';
  redirect(`${back}?${text(formData.get('state'))}`);
}

export async function deleteViewAction(formData: FormData): Promise<void> {
  const scope = scopeOf(formData.get('scope'));
  const ctx = await resolveViewerCtx(scope, text(formData.get('tenant')) || undefined);
  if (!ctx) redirect('/sign-in');
  await deleteView(ctx, text(formData.get('id')));
  const base = text(formData.get('base'));
  const back = base.startsWith('/') && !base.startsWith('//') ? base : '/dashboard/data';
  redirect(
    viewerHref(back, { tenant: text(formData.get('tenant')), table: text(formData.get('table')) })
  );
}
