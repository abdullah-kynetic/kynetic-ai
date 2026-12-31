import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getEnv } from '@/server/env';
import { OUTREACH_FIELDS } from '@/server/outreach';
import { agencyCaller } from '../../../agency/caller';
import { ImportForm } from './import-form';

export const dynamic = 'force-dynamic';

export default async function OutreachImportPage() {
  if (!getEnv().OUTREACH_TRACKER_ENABLED) notFound();
  await agencyCaller();
  return (
    <div className='space-y-4'>
      <Link href='/admin/prospecting/outreach' className='text-sm underline'>
        Back to today
      </Link>
      <h2 className='text-lg font-medium'>Import a CSV</h2>
      <p className='text-muted-foreground text-sm'>
        Columns read: {OUTREACH_FIELDS.join(', ')}. Only business_name is required. Rows in Florida
        or Oklahoma, toll free numbers and rows already tracked are skipped. Run the preview first.
      </p>
      <ImportForm />
    </div>
  );
}
