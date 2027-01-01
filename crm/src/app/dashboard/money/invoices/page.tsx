import { DocList, LIST_LIMIT, NewDocLink } from '@/components/money/doc-list';
import { ModuleOff } from '@/components/money/off';
import { longDate } from '@/components/money/format';
import { invoiceStatus, statusFilters } from '@/components/money/status';
import { listInvoices } from '@/server/invoices';
import { moneyPageContext } from '@/server/money/page';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Invoices', robots: { index: false, follow: false } };

const STATUSES = ['draft', 'sent', 'viewed', 'partially_paid', 'paid', 'void'];

export default async function InvoicesPage({
  searchParams
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const [{ on, ctx }, { status }] = await Promise.all([moneyPageContext('invoices'), searchParams]);
  if (!on) return <ModuleOff what='Invoices' />;
  const active = STATUSES.find((s) => s === status) ?? '';
  const rows = await listInvoices(ctx, { status: active || undefined, limit: LIST_LIMIT });
  return (
    <DocList
      base='/dashboard/money/invoices'
      noun='invoice'
      dateHeading='Due'
      filters={statusFilters(invoiceStatus, STATUSES)}
      active={active}
      rows={rows.map((i) => ({
        id: i.id,
        name: i.number ?? 'Draft',
        date: i.dueOn ? `Due ${longDate(i.dueOn)}` : 'No due date',
        status: invoiceStatus(i.status),
        totalMinor: i.totalMinor
      }))}
      empty={active ? 'No invoices with this status.' : 'No invoices yet.'}
      action={<NewDocLink href='/dashboard/money/invoices/new'>New invoice</NewDocLink>}
    />
  );
}
