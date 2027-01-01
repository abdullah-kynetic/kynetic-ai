// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import { notFound } from 'next/navigation';
import { ModuleOff } from '@/components/money/off';
import { InvoiceActions, RecordPayment, RefundForm } from '@/components/money/doc-actions';
import { longDate, usd } from '@/components/money/format';
import { Paper, PaperMeta, PaperTerms } from '@/components/money/paper';
import { PrintButton } from '@/components/money/print-button';
import { PaperLines, PaperTotals, totalRows } from '@/components/money/public-lines';
import { invoiceStatus } from '@/components/money/status';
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
  const status = invoiceStatus(invoice.status);
  return (
    <div className='grid max-w-3xl gap-4'>
      <div data-print-hide className='flex flex-wrap items-start justify-between gap-3'>
        <InvoiceActions
          id={invoice.id}
          status={invoice.status}
          sendEnabled={env.INVOICES_SEND_ENABLED}
          isOwner={page.isOwner}
        />
        <PrintButton />
      </div>
      <Paper>
        <div className='flex flex-wrap items-start justify-between gap-3'>
          <div className='min-w-0'>
            <p className='text-muted-foreground text-sm break-words'>{page.business}</p>
            <h2 className='text-2xl font-medium'>{invoice.number ?? 'Draft invoice'}</h2>
          </div>
          <StatusPill tone={status.tone}>{status.label}</StatusPill>
        </div>
        <PaperMeta
          items={[
            ['Issued', longDate(invoice.issuedAt)],
            ['Due', longDate(invoice.dueOn)]
          ]}
        />
        <section aria-label='Items' className='grid gap-3'>
          <PaperLines
            lines={lines.map((l) => ({
              description: l.description,
              quantity: Number(l.quantity),
              unitPriceMinor: l.unitPriceMinor,
              lineTotalMinor: l.lineTotalMinor
            }))}
          />
          <PaperTotals
            rows={[
              ...totalRows(invoice),
              { label: 'Paid', minor: invoice.amountPaidMinor },
              { label: 'Balance', minor: balance, strong: true }
            ]}
          />
        </section>
        <PaperTerms text={invoice.termsText} />
      </Paper>
      {balance > 0 && invoice.status !== 'draft' && invoice.status !== 'void' ? (
        <div data-print-hide className='grid'>
          <RecordPayment id={invoice.id} balanceMinor={balance} />
        </div>
      ) : null}
      {payments.length > 0 ? (
        <section data-print-hide aria-label='Payments' className='grid gap-2'>
          <h3 className='font-medium'>Payments</h3>
          <ul className='bg-card divide-y rounded-xl border'>
            {payments.map((p) => (
              <li key={p.id} className='flex flex-wrap items-center justify-between gap-2 p-3'>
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
