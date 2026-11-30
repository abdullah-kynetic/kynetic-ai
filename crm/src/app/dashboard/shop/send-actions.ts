'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { audit } from '@/server/audit';
import { AppError } from '@/server/errors';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { loadShellContext } from '@/server/shell';
import { askShopReviews, sendAwaySummaryNow, sendBringBack } from '@/server/shop';
import { withTenant } from '@/server/tenancy';

async function shopWriter() {
  const [h, c] = await Promise.all([headers(), cookies()]);
  const shell = await loadShellContext(
    h,
    c.get('tenant_id')?.value,
    undefined,
    c.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell?.tenant) throw new AppError('UNAUTHENTICATED');
  const ctx = { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role };
  if (shell.viewAs?.readOnly) {
    await withTenant(ctx, (tx) =>
      audit(tx, { action: 'viewas.write_denied', entity: 'tenant', entityId: ctx.tenantId })
    );
    throw new AppError('FORBIDDEN');
  }
  return ctx;
}

function noticeOf(result: { status: string; reason?: string }): string {
  if (result.status === 'sent') return 'sent';
  if (result.reason === 'shop_away') return 'away';
  if (result.reason === 'no_address') return 'no_address';
  return 'blocked';
}

export async function sendBringBackAction(formData: FormData) {
  const contactId = formData.get('contactId');
  if (typeof contactId !== 'string' || !contactId) throw new AppError('VALIDATION_FAILED');
  const result = await sendBringBack(await shopWriter(), contactId);
  redirect(
    `/dashboard/shop/customers?bring=${encodeURIComponent(contactId)}&notice=${noticeOf(result)}`
  );
}

export async function askForReviewsAction() {
  const result = await askShopReviews(await shopWriter());
  const notice = result.blocked > 0 || result.queued === 0 ? 'blocked' : 'queued';
  redirect(`/dashboard/shop/reviews?notice=${notice}`);
}

export async function sendSummaryAction() {
  const result = await sendAwaySummaryNow(await shopWriter());
  redirect(`/dashboard/shop/away?notice=${noticeOf(result)}`);
}
