'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { decideAdminAccess } from '@/server/admin';
import { approveRecipeVersion, RecipeApprovalError, revokeRecipeApproval } from '@/server/agents';

// SPEC-4-09 section 10. Approve and Revoke on Recipe quality. Kynetic admins only; a VA can look.
// Approving needs a passing, current report (the server function checks); nothing here runs a model.

const PAGE = '/admin/settings/recipe-quality';
const back = (q: Record<string, string>) => `${PAGE}?${new URLSearchParams(q).toString()}`;

async function adminCtx() {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok' || access.role !== 'admin') redirect(back({ error: 'forbidden' }));
  return { userId: access.user.id, role: access.role };
}

const field = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

export async function approveAction(form: FormData): Promise<void> {
  const ctx = await adminCtx();
  let target = back({ saved: 'approved' });
  try {
    await approveRecipeVersion(ctx, {
      recipeKey: field(form, 'recipeKey'),
      recipeVersion: Number(field(form, 'recipeVersion')),
      evalReportId: field(form, 'reportId')
    });
  } catch (err) {
    target = back({ error: err instanceof RecipeApprovalError ? err.code : 'failed' });
  }
  revalidatePath(PAGE);
  redirect(target);
}

export async function revokeAction(form: FormData): Promise<void> {
  const ctx = await adminCtx();
  let target = back({ saved: 'revoked' });
  try {
    await revokeRecipeApproval(ctx, {
      recipeKey: field(form, 'recipeKey'),
      recipeVersion: Number(field(form, 'recipeVersion'))
    });
  } catch {
    target = back({ error: 'failed' });
  }
  revalidatePath(PAGE);
  redirect(target);
}
