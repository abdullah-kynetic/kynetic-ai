import { DocList, LIST_LIMIT, NewDocLink } from '@/components/money/doc-list';
import { ModuleOff } from '@/components/money/off';
import { longDate } from '@/components/money/format';
import { quoteStatus, statusFilters } from '@/components/money/status';
import { moneyPageContext } from '@/server/money/page';
import { listQuotes } from '@/server/quotes';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Quotes', robots: { index: false, follow: false } };

const STATUSES = ['draft', 'sent', 'viewed', 'accepted', 'declined', 'expired', 'void'] as const;

export default async function QuotesPage({
  searchParams
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const [{ on, ctx }, { status }] = await Promise.all([moneyPageContext('quotes'), searchParams]);
  if (!on) return <ModuleOff what='Quotes' />;
  const active = STATUSES.find((s) => s === status) ?? '';
  const rows = await listQuotes(ctx, { status: active || undefined, limit: LIST_LIMIT });
  return (
    <DocList
      base='/dashboard/money/quotes'
      noun='quote'
      dateHeading='Valid until'
      filters={statusFilters(quoteStatus, [...STATUSES])}
      active={active}
      rows={rows.map((q) => ({
        id: q.id,
        name: `${q.number} · ${q.title}`,
        date: q.validUntil ? `Valid until ${longDate(q.validUntil)}` : 'No expiry',
        status: quoteStatus(q.status),
        totalMinor: q.totalMinor
      }))}
      empty={active ? 'No quotes with this status.' : 'No quotes yet. Create your first.'}
      action={<NewDocLink href='/dashboard/money/quotes/new'>New quote</NewDocLink>}
    />
  );
}
