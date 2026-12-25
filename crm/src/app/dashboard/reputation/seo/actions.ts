'use server';

import { AppError, toErrorResult } from '@/server/errors';
import {
  createSampleRankGridRun,
  ensureGbpChecklist,
  importRankGridRun,
  runPaidRankGrid,
  setGbpItem,
  setRankGridBudget,
  GBP_STATUSES
} from '@/server/rank-grid';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { loadShellContext } from '@/server/shell';
import { revalidatePath } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';

// SPEC-SEO addendum. Admin forms for the rank grid and the GBP checklist. Each action rebuilds the caller
// from the session, so the page cannot hand it a role. The service layer then enforces the admin rule, the
// RANK_GRID_ENABLED flag and the seo module. Nothing here sends anything.
const PAGE = '/dashboard/reputation/seo';

async function caller() {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(
    requestHeaders,
    cookieStore.get('tenant_id')?.value,
    undefined,
    cookieStore.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell) throw new AppError('UNAUTHENTICATED');
  if (!shell.tenant) throw new AppError('FORBIDDEN');
  const ctx = {
    tenantId: shell.tenant.id,
    userId: shell.user.id,
    role: shell.role,
    readOnly: shell.viewAs?.readOnly ?? false
  };
  const actor = {
    userId: shell.user.id,
    kyneticRole: shell.role === 'admin' ? ('admin' as const) : null,
    membership: null,
    viewAs: shell.viewAs ? { tenantId: shell.tenant.id, write: !shell.viewAs.readOnly } : null
  };
  return { ctx, actor } as const;
}

const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const num = (f: FormData, k: string) => (text(f, k) === '' ? Number.NaN : Number(text(f, k)));

/** Runs the body, then sends the browser back to the page with the new run or the error message. */
async function finish(body: () => Promise<string | undefined>): Promise<never> {
  let to = PAGE;
  try {
    const runId = await body();
    revalidatePath(PAGE);
    if (runId) to = `${PAGE}?run=${runId}`;
  } catch (error) {
    const message = toErrorResult(error).body.error.message;
    to = `${PAGE}?grid_error=${encodeURIComponent(String(message).slice(0, 300))}`;
  }
  redirect(to);
}

function gridInput(f: FormData) {
  const [shape, count] = text(f, 'layout').split(':');
  return {
    keyword: text(f, 'keyword'),
    businessName: text(f, 'businessName'),
    shape: shape === 'square' ? ('square' as const) : ('hex' as const),
    pointCount: Number(count),
    radiusMiles: num(f, 'radiusMiles'),
    center: { lat: num(f, 'lat'), lng: num(f, 'lng') },
    depth: Number.isNaN(num(f, 'depth')) ? 20 : num(f, 'depth'),
    ...(text(f, 'placeId') ? { placeId: text(f, 'placeId') } : {})
  };
}

export async function createSampleRunAction(f: FormData) {
  return finish(async () => {
    const { ctx, actor } = await caller();
    return (await createSampleRankGridRun(ctx, actor, gridInput(f))).id;
  });
}

export async function importRunAction(f: FormData) {
  return finish(async () => {
    const { ctx, actor } = await caller();
    const file = f.get('file');
    const body = file instanceof File && file.size > 0 ? await file.text() : text(f, 'pasted');
    return (
      await importRankGridRun(ctx, actor, {
        text: body,
        ...(text(f, 'keyword') ? { keyword: text(f, 'keyword') } : {}),
        ...(text(f, 'businessName') ? { businessName: text(f, 'businessName') } : {}),
        ...(text(f, 'lane') ? { lane: text(f, 'lane') } : {}),
        ...(text(f, 'ranOn') ? { ranOn: text(f, 'ranOn') } : {})
      })
    ).id;
  });
}

export async function paidRunAction(f: FormData) {
  return finish(async () => {
    const { ctx, actor } = await caller();
    return (await runPaidRankGrid(ctx, actor, gridInput(f))).id;
  });
}

export async function setBudgetAction(f: FormData) {
  return finish(async () => {
    const { ctx, actor } = await caller();
    await setRankGridBudget(ctx, actor, {
      paidEnabled: f.get('paidEnabled') === 'on',
      maxLookupsPerRun: num(f, 'maxPerRun') || 0,
      maxLookupsPerMonth: num(f, 'maxPerMonth') || 0
    });
    return undefined;
  });
}

export async function setupGbpAction() {
  return finish(async () => {
    const { ctx, actor } = await caller();
    await ensureGbpChecklist(ctx, actor);
    return undefined;
  });
}

export async function setGbpItemAction(f: FormData) {
  return finish(async () => {
    const { ctx, actor } = await caller();
    const status = text(f, 'status') as (typeof GBP_STATUSES)[number];
    await setGbpItem(ctx, actor, text(f, 'id'), { status, note: String(f.get('note') ?? '') });
    return undefined;
  });
}
