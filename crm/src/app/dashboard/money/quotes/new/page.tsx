import { DocumentForm } from '@/components/money/document-form';
import { ModuleOff } from '@/components/money/off';
import { moneyPageContext } from '@/server/money/page';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'New quote', robots: { index: false, follow: false } };

export default async function NewQuotePage() {
  const { on } = await moneyPageContext('quotes');
  if (!on) return <ModuleOff what='Quotes' />;
  return <DocumentForm kind='quote' />;
}
