import { headers } from 'next/headers';
import { PublicLines } from '@/components/money/public-lines';
import { PublicNotice, PublicShell } from '@/components/money/public-shell';
import { longDate, usd } from '@/components/money/format';
import { PaymentCheck } from '@/components/money/payment-check';
import { clientIp } from '@/server/security/with-api';
import { getPublicInvoice } from '@/server/invoices';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your invoice', robots: { index: false, follow: false } };

// SPEC-3-05 section 10. `?return=1` is where the processor sends the customer back: it only shows
// "Checking your payment..." and polls a read-only status; it never marks anything paid.
export default async function PublicInvoicePage({
  params,
  searchParams
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ return?: string }>;
}) {
  const [{ token }, sp, h] = await Promise.all([params, searchParams, headers()]);
  let invoice = null;
  try {
    invoice = await getPublicInvoice(token, {
      ip: clientIp(new Request('http://x', { headers: h }))
    });
  } catch {
    invoice = null;
  }
  if (!invoice)
    return <PublicNotice title='Invoice' body='This link is not valid or has expired.' />;
  if (invoice.state === 'void')
    return <PublicNotice title={invoice.business} body='This invoice is not available.' />;

  return (
    <PublicShell business={invoice.business} title={`Invoice ${invoice.number}`}>
      {invoice.customerFirstName ? <p>Hi {invoice.customerFirstName},</p> : null}
      <PublicLines
        lines={invoice.lines}
        subtotalMinor={invoice.subtotalMinor}
        taxMinor={invoice.taxMinor}
        totalMinor={invoice.totalMinor}
      />
      {invoice.amountPaidMinor > 0 ? (
        <p className='text-sm'>
          Paid so far: {usd(invoice.amountPaidMinor)}. Balance: {usd(invoice.balanceMinor)}.
        </p>
      ) : null}
      {invoice.dueOn && invoice.state !== 'paid' ? (
        <p className='text-sm'>Due {longDate(invoice.dueOn)}.</p>
      ) : null}
      {invoice.termsText ? (
        <section
          aria-label='Terms'
          className='bg-muted/40 rounded-lg p-3 text-sm whitespace-pre-wrap'
        >
          {invoice.termsText}
        </section>
      ) : null}
      {invoice.state === 'paid' ? (
        <p role='status' className='font-medium'>
          Paid{invoice.paidAt ? ` on ${longDate(invoice.paidAt)}` : ''}. Thank you.
        </p>
      ) : sp.return === '1' ? (
        <PaymentCheck token={token} />
      ) : invoice.paymentUrl ? (
        <div className='bg-background/95 sticky bottom-0 -mx-4 border-t p-4 sm:static sm:mx-0 sm:border-0 sm:p-0'>
          <a
            href={invoice.paymentUrl}
            className='bg-primary text-primary-foreground focus-visible:ring-ring inline-flex min-h-11 w-full items-center justify-center rounded-md px-4 text-sm font-medium focus-visible:ring-2 focus-visible:outline-none sm:w-auto'
          >
            Pay {usd(invoice.balanceMinor)}
          </a>
        </div>
      ) : (
        <p role='status' className='font-medium'>
          Pay {invoice.business} directly: {usd(invoice.balanceMinor)} is due.
        </p>
      )}
    </PublicShell>
  );
}
