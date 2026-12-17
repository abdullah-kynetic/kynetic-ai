import Link from 'next/link';
import { ModuleOff } from '@/components/money/off';
import { longDate, usd } from '@/components/money/format';
import { StatusPill, type Tone } from '@/components/ui/status-pill';
import { moneyPageContext } from '@/server/money/page';
import { listQuotes } from '@/server/quotes';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Quotes', robots: { index: false, follow: false } };

const tone: Record<string, Tone> = {
  draft: 'neutral',
  sent: 'attention',
  viewed: 'attention',
  accepted: 'gain',
  declined: 'alert',
  expired: 'alert',
  void: 'neutral'
};

export default async function QuotesPage() {
  const { on, ctx } = await moneyPageContext('quotes');
  if (!on) return <ModuleOff what='Quotes' />;
  const rows = await listQuotes(ctx, { limit: 100 });
  return (
    <div className='grid gap-4'>
      <Link
        href='/dashboard/money/quotes/new'
        className='bg-primary text-primary-foreground inline-flex min-h-11 items-center justify-self-start rounded-md px-4 text-sm font-medium'
      >
        New quote
      </Link>
      {rows.length === 0 ? (
        <p>No quotes yet. Create your first.</p>
      ) : (
        <ul className='grid gap-2'>
          {rows.map((q) => (
            <li key={q.id}>
              <Link
                href={`/dashboard/money/quotes/${q.id}`}
                className='bg-card flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg border p-3'
              >
                <span className='min-w-0'>
                  <span className='block font-medium'>
                    {q.number} · {q.title}
                  </span>
                  <span className='text-muted-foreground block text-sm'>
                    {q.validUntil ? `Valid until ${longDate(q.validUntil)}` : 'No expiry'}
                  </span>
                </span>
                <span className='flex items-center gap-2'>
                  {usd(q.totalMinor)}{' '}
                  <StatusPill tone={tone[q.status] ?? 'neutral'}>
                    {q.status.charAt(0).toUpperCase() + q.status.slice(1)}
                  </StatusPill>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
