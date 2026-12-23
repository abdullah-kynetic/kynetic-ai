import { notFound } from 'next/navigation';
import { ShopPage } from '@/components/shop/shop-page';
import { estimateIntakeEnabled } from '@/server/shop';
import { shopContext } from '../../_lib/context';
import { EstimateForm } from './estimate-form';

export const dynamic = 'force-dynamic';

export default async function NewEstimatePage() {
  if (!estimateIntakeEnabled()) notFound();
  const ctx = await shopContext();
  return (
    <ShopPage
      ctx={ctx}
      title='Add estimate'
      description='Type in an estimate from the estimating system. The same estimate number updates the same job.'
    >
      <EstimateForm />
    </ShopPage>
  );
}
