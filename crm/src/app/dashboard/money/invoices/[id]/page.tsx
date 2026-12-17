import { notFound } from 'next/navigation';
import { ModuleOff } from '@/components/money/off';
import { InvoiceActions, RecordPayment, RefundForm } from '@/components/money/doc-actions';
import { longDate, usd } from '@/components/money/format';
import { PublicLines } from '@/components/money/public-lines';
import { StatusPill } from '@/components/ui/status-pill';
import { getEnv } from '@/server/env';
import { getInvoice } from '@/server/invoices';
import { moneyPageContext } from '@/server/money/page';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Invoice', robots: { index: false, follow: false } };

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, page] = await Promise.all([params, moneyPageContext('invoices')]);
  if (!page.on) return <ModuleOff what='Invoices' />;
  const detail = await getInvoice(page.ctx, id).catch(() => null);
  if (!detail) notFound();
  const { invoice, lines, payments } = detail;
  const balance = Math.max(invoice.totalMinor - invoice.amountPaidMinor, 0);
  const env = getEnv();
  return (
    <div className='grid max-w-3xl gap-5'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 className='text-xl font-medium'>{invoice.number ?? 'Draft invoice'}</h2>
        <StatusPill tone={invoice.status === 'paid' ? 'gain' : 'neutral'}>
          {invoice.status === 'partially_paid'
            ? 'Partly paid'
            : invoice.status.charAt(0).toUpperCase() + invoice.status.slice(1)}
        </StatusPill>
      </div>
      <PublicLines
        lines={lines.map((l) => ({
          description: l.description,
          quantity: Number(l.quantity),
          unitPriceMinor: l.unitPriceMinor,
          lineTotalMinor: l.lineTotalMinor
        }))}
        subtotalMinor={invoice.subtotalMinor}
        taxMinor={invoice.taxMinor}
        totalMinor={invoice.totalMinor}
      />
      <p className='text-sm'>
        Paid {usd(invoice.amountPaidMinor)}. Balance {usd(balance)}.
        {invoice.dueOn ? ` Due ${longDate(invoice.dueOn)}.` : ''}
      </p>
      <InvoiceActions
        id={invoice.id}
        status={invoice.status}
        sendEnabled={env.INVOICES_SEND_ENABLED}
        isOwner={page.isOwner}
      />
      {balance > 0 && invoice.status !== 'draft' && invoice.status !== 'void' ? (
        <RecordPayment id={invoice.id} balanceMinor={balance} />
      ) : null}
      {payments.length > 0 ? (
        <section aria-label='Payments' className='grid gap-2'>
          <h3 className='font-medium'>Payments</h3>
          <ul className='grid gap-2'>
            {payments.map((p) => (
              <li
                key={p.id}
                className='bg-card flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3'
              >
                <span>
                  {usd(p.amountMinor)} by {p.method}
                  {p.verified ? '' : ' · Recorded by you, not verified automatically'}
                </span>
                {page.isOwner && env.REFUNDS_ENABLED ? (
                  <RefundForm
                    id={invoice.id}
                    payment={{ id: p.id, amountMinor: p.amountMinor }}
                    customer='the customer'
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
