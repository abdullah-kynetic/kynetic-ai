import Link from 'next/link';
import { ModuleOff } from '@/components/money/off';
import { longDate, usd } from '@/components/money/format';
import { StatusPill, type Tone } from '@/components/ui/status-pill';
import { listInvoices } from '@/server/invoices';
import { moneyPageContext } from '@/server/money/page';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Invoices', robots: { index: false, follow: false } };

const tone: Record<string, Tone> = {
  draft: 'neutral',
  sent: 'attention',
  viewed: 'attention',
  partially_paid: 'attention',
  paid: 'gain',
  void: 'neutral'
};
const label = (s: string) =>
  s === 'partially_paid' ? 'Partly paid' : s.charAt(0).toUpperCase() + s.slice(1);

export default async function InvoicesPage() {
  const { on, ctx } = await moneyPageContext('invoices');
  if (!on) return <ModuleOff what='Invoices' />;
  const rows = await listInvoices(ctx, { limit: 100 });
  return (
    <div className='grid gap-4'>
      <Link
        href='/dashboard/money/invoices/new'
        className='bg-primary text-primary-foreground inline-flex min-h-11 items-center justify-self-start rounded-md px-4 text-sm font-medium'
      >
        New invoice
      </Link>
      {rows.length === 0 ? (
        <p>No invoices yet.</p>
      ) : (
        <ul className='grid gap-2'>
          {rows.map((i) => (
            <li key={i.id}>
              <Link
                href={`/dashboard/money/invoices/${i.id}`}
                className='bg-card flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg border p-3'
              >
                <span className='min-w-0'>
                  <span className='block font-medium'>{i.number ?? 'Draft'}</span>
                  <span className='text-muted-foreground block text-sm'>
                    {i.dueOn ? `Due ${longDate(i.dueOn)}` : 'No due date'}
                  </span>
                </span>
                <span className='flex items-center gap-2'>
                  {usd(i.totalMinor)}{' '}
                  <StatusPill tone={tone[i.status] ?? 'neutral'}>{label(i.status)}</StatusPill>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
