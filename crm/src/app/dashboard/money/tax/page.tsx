import { ModuleOff } from '@/components/money/off';
import { TaxForm } from '@/components/money/tax-form';
import { moneyPageContext } from '@/server/money/page';
import { getTaxSettings } from '@/server/tax';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Tax settings',
  robots: { index: false, follow: false }
};

// SPEC-3-10. Staff read; the owner saves.
export default async function TaxSettingsPage() {
  const { on, ctx, isOwner } = await moneyPageContext('invoices');
  if (!on) return <ModuleOff what='Invoices' />;
  const s = await getTaxSettings(ctx);
  return (
    <div className='grid gap-4'>
      <h2 className='text-lg font-medium'>Tax settings</h2>
      <div className='bg-card max-w-2xl rounded-xl border p-4 sm:p-6'>
        <TaxForm initial={s} canEdit={isOwner} />
      </div>
    </div>
  );
}
