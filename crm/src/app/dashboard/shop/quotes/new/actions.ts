'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { audit } from '@/server/audit';
import { normalizePhone } from '@/server/contacts/phone';
import { parseMoneyToCents } from '@/server/deals';
import { AppError } from '@/server/errors';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { requireModule } from '@/server/modules';
import { loadShellContext } from '@/server/shell';
import { estimateIntakeEnabled, ingestEstimate } from '@/server/shop';
import { withTenant } from '@/server/tenancy';

export type EstimateFormState = {
  error?: string;
  fieldErrors?: Partial<Record<'name' | 'phone' | 'number' | 'total' | 'insurer', string>>;
  values?: Record<string, string>;
};

const text = (v: FormDataEntryValue | null) => (typeof v === 'string' ? v.trim() : '');

/** The manual fallback for estimate intake: same ingest as the webhook, nothing is sent to anyone. */
export async function addEstimate(
  _prev: EstimateFormState,
  form: FormData
): Promise<EstimateFormState> {
  if (!estimateIntakeEnabled()) throw new AppError('NOT_FOUND');
  const [h, c] = await Promise.all([headers(), cookies()]);
  const shell = await loadShellContext(
    h,
    c.get('tenant_id')?.value,
    undefined,
    c.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell?.tenant) throw new Error('unauthorized');
  const ctx = {
    tenantId: shell.tenant.id,
    userId: shell.user.id,
    role: shell.role
  };
  await requireModule(ctx, 'shop_ops');
  if (shell.viewAs?.readOnly) {
    await withTenant(ctx, (tx) => audit(tx, { action: 'viewas.write_denied', entity: 'deal' }));
    throw new AppError('FORBIDDEN');
  }
  const values = Object.fromEntries(
    [
      'name',
      'phone',
      'number',
      'claim',
      'year',
      'make',
      'model',
      'payment',
      'insurer',
      'total',
      'status'
    ].map((k) => [k, text(form.get(k))])
  ) as Record<string, string>;

  const fieldErrors: NonNullable<EstimateFormState['fieldErrors']> = {};
  const phone = normalizePhone(values.phone!);
  const cents = parseMoneyToCents(values.total!);
  if (!values.name) fieldErrors.name = 'Enter the customer name.';
  if (!phone) fieldErrors.phone = 'Enter a valid phone number.';
  if (!values.number && !values.claim) fieldErrors.number = 'Enter the estimate or claim number.';
  if (cents === null) fieldErrors.total = 'Enter the estimate total, like 4250.00.';
  const insurance = values.payment === 'insurance';
  if (insurance && !values.insurer) fieldErrors.insurer = 'Enter the insurance company.';
  if (values.year && !/^\d{4}$/.test(values.year)) {
    return {
      fieldErrors,
      error: 'Enter a four-digit year, or leave it empty.',
      values
    };
  }
  if (Object.keys(fieldErrors).length) return { fieldErrors, values };

  const [first, ...rest] = values.name!.split(/\s+/);
  const status = ['quoted', 'approved', 'declined'].includes(values.status!)
    ? (values.status as 'quoted' | 'approved' | 'declined')
    : 'quoted';
  const result = await ingestEstimate(ctx, {
    estimateNumber: values.number || undefined,
    claimNumber: values.claim || undefined,
    firstName: first!,
    lastName: rest.join(' ') || undefined,
    phone: phone!,
    vehicle: {
      year: values.year ? Number(values.year) : undefined,
      make: values.make || undefined,
      model: values.model || undefined
    },
    paymentType: insurance ? 'insurance' : 'out_of_pocket',
    insurer: insurance ? values.insurer : undefined,
    totalCents: cents!,
    status,
    source: 'manual'
  });
  revalidatePath('/dashboard/shop/quotes');
  revalidatePath('/dashboard/shop/jobs');
  redirect(`/dashboard/shop/quotes${result.created ? '' : '?updated=1'}`);
}
