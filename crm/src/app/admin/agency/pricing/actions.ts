'use server';
import { revalidatePath } from 'next/cache';
import { agencyCaller } from '../caller';
import {
  createCatalogItem,
  setCatalogItemStatus,
  updateCatalogItem,
  updatePricingSettings
} from '@/server/agency/pricing';

const num = (form: FormData, name: string) => Number(String(form.get(name) ?? '').trim());
const dollarsToCents = (form: FormData, name: string) => Math.round(num(form, name) * 100);
const optionalCents = (form: FormData, name: string) =>
  String(form.get(name) ?? '').trim() === '' ? null : dollarsToCents(form, name);

export async function savePricingSettingsAction(form: FormData) {
  const cap = String(form.get('ratioCapPercent') ?? '').trim();
  await updatePricingSettings(await agencyCaller(), {
    floorPercent: num(form, 'floorPercent'),
    ratioCapPercent: cap === '' ? null : Number(cap),
    founderPercent: num(form, 'founderPercent'),
    founderSlots: num(form, 'founderSlots'),
    extraLocationSetupPercent: num(form, 'extraLocationSetupPercent'),
    extraLocationMonthlyPercent: num(form, 'extraLocationMonthlyPercent'),
    termDiscount6Percent: num(form, 'termDiscount6Percent'),
    termDiscount12Percent: num(form, 'termDiscount12Percent'),
    tenXMultiple: num(form, 'tenXMultiple'),
    founderSlotReturnsOnCancel: form.get('founderSlotReturnsOnCancel') === 'on'
  });
  revalidatePath('/admin/agency/pricing');
  revalidatePath('/admin/settings/pricing');
}

export async function saveCatalogItemAction(form: FormData) {
  const caller = await agencyCaller();
  const fields = {
    name: String(form.get('name') ?? ''),
    phase: num(form, 'phase'),
    setupCents: dollarsToCents(form, 'setup'),
    monthlyCents: dollarsToCents(form, 'monthly'),
    anchorSetupCents: optionalCents(form, 'anchorSetup'),
    anchorMonthlyCents: optionalCents(form, 'anchorMonthly'),
    needsConsent: form.get('needsConsent') === 'on',
    placement: String(form.get('placement') ?? 'core'),
    sortOrder: num(form, 'sortOrder') || 0
  };
  const id = String(form.get('id') ?? '');
  if (id) await updateCatalogItem(caller, { id, ...fields });
  else
    await createCatalogItem(caller, {
      key: String(form.get('key') ?? ''),
      ...fields
    });
  revalidatePath('/admin/agency/pricing');
  revalidatePath('/admin/settings/pricing');
}

export async function setCatalogStatusAction(form: FormData) {
  await setCatalogItemStatus(await agencyCaller(), {
    id: String(form.get('id') ?? ''),
    status: String(form.get('status') ?? '')
  });
  revalidatePath('/admin/agency/pricing');
  revalidatePath('/admin/settings/pricing');
}
