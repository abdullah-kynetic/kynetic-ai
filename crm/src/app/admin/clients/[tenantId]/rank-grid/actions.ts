'use server';

import { decideAdminAccess } from '@/server/admin';
import { resolveActor } from '@/server/auth';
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
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { isViewingAs } from '../../../view-as-guard';

// SPEC-SEO addendum. Admin forms for the rank grid and the GBP checklist, on the admin client page (the
// client's own SEO page is read only, and view-as is read only too). Each action checks the staff session
// itself: only a Kynetic admin, never in a view-as session. The service layer then enforces the admin rule,
// the RANK_GRID_ENABLED flag and the seo module. Nothing here sends anything.
async function caller(tenantId: string) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok' || access.role !== 'admin' || (await isViewingAs(access.user)))
    throw new AppError('FORBIDDEN', { message: 'Only a Kynetic admin can change this.' });
  const ctx = { tenantId, userId: access.user.id, role: 'admin' as const };
  return { ctx, actor: await resolveActor(access.user) } as const;
}

const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const num = (f: FormData, k: string) => (text(f, k) === '' ? Number.NaN : Number(text(f, k)));

/** Runs the body, then sends the browser back to the page with the new run or the error message. */
async function finish(tenantId: string, body: () => Promise<string | undefined>): Promise<never> {
  const page = `/admin/clients/${encodeURIComponent(tenantId)}/rank-grid`;
  let to = page;
  try {
    const runId = await body();
    revalidatePath(page);
    if (runId) to = `${page}?run=${runId}`;
  } catch (error) {
    const message = toErrorResult(error).body.error.message;
    to = `${page}?grid_error=${encodeURIComponent(String(message).slice(0, 300))}`;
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

export async function createSampleRunAction(tenantId: string, f: FormData) {
  return finish(tenantId, async () => {
    const { ctx, actor } = await caller(tenantId);
    return (await createSampleRankGridRun(ctx, actor, gridInput(f))).id;
  });
}

export async function importRunAction(tenantId: string, f: FormData) {
  return finish(tenantId, async () => {
    const { ctx, actor } = await caller(tenantId);
    const file = f.get('file');
    const body = file instanceof File && file.size > 0 ? await file.text() : text(f, 'pasted');
    return (
      await importRankGridRun(ctx, actor, {
        text: body,
        ...(text(f, 'keyword') ? { keyword: text(f, 'keyword') } : {}),
        ...(text(f, 'businessName') ? { businessName: text(f, 'businessName') } : {}),
        ...(text(f, 'lane') ? { lane: text(f, 'lane') } : {}),
        ...(text(f, 'ranOn') ? { ranOn: text(f, 'ranOn') } : {}),
        isSample: f.get('isSample') === 'on'
      })
    ).id;
  });
}

export async function paidRunAction(tenantId: string, f: FormData) {
  return finish(tenantId, async () => {
    const { ctx, actor } = await caller(tenantId);
    return (await runPaidRankGrid(ctx, actor, gridInput(f))).id;
  });
}

export async function setBudgetAction(tenantId: string, f: FormData) {
  return finish(tenantId, async () => {
    const { ctx, actor } = await caller(tenantId);
    await setRankGridBudget(ctx, actor, {
      paidEnabled: f.get('paidEnabled') === 'on',
      maxLookupsPerRun: num(f, 'maxPerRun') || 0,
      maxLookupsPerMonth: num(f, 'maxPerMonth') || 0
    });
    return undefined;
  });
}

export async function setupGbpAction(tenantId: string) {
  return finish(tenantId, async () => {
    const { ctx, actor } = await caller(tenantId);
    await ensureGbpChecklist(ctx, actor);
    return undefined;
  });
}

export async function setGbpItemAction(tenantId: string, f: FormData) {
  return finish(tenantId, async () => {
    const { ctx, actor } = await caller(tenantId);
    const status = text(f, 'status') as (typeof GBP_STATUSES)[number];
    await setGbpItem(ctx, actor, text(f, 'id'), { status, note: String(f.get('note') ?? '') });
    return undefined;
  });
}
