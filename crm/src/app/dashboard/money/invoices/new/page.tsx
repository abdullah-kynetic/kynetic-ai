import { DocumentForm } from '@/components/money/document-form';
import { ModuleOff } from '@/components/money/off';
import { moneyPageContext } from '@/server/money/page';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'New invoice', robots: { index: false, follow: false } };

export default async function NewInvoicePage() {
  const { on } = await moneyPageContext('invoices');
  if (!on) return <ModuleOff what='Invoices' />;
  return <DocumentForm kind='invoice' />;
}
