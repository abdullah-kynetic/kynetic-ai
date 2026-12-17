import { headers } from 'next/headers';
import { PublicLines } from '@/components/money/public-lines';
import { PublicNotice, PublicShell } from '@/components/money/public-shell';
import { longDate } from '@/components/money/format';
import { QuoteDecision } from '@/components/money/quote-decision';
import { clientIp } from '@/server/security/with-api';
import { getPublicQuote } from '@/server/quotes';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your quote', robots: { index: false, follow: false } };

// SPEC-3-04 section 10. A bad, expired or switched-off link always shows the same sentence.
export default async function PublicQuotePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const h = await headers();
  let quote = null;
  try {
    quote = await getPublicQuote(token, { ip: clientIp(new Request('http://x', { headers: h })) });
  } catch {
    quote = null;
  }
  if (!quote) return <PublicNotice title='Quote' body='This quote link is not valid.' />;
  if (quote.state === 'void')
    return <PublicNotice title={quote.business} body='This quote is no longer available.' />;

  return (
    <PublicShell business={quote.business} title={`Quote ${quote.number}: ${quote.title}`}>
      {quote.customerFirstName ? <p>Hi {quote.customerFirstName},</p> : null}
      <PublicLines
        lines={quote.lines}
        subtotalMinor={quote.subtotalMinor}
        taxMinor={quote.taxMinor}
        taxLabel={quote.taxLabel}
        totalMinor={quote.totalMinor}
      />
      {quote.validUntil && quote.state === 'open' ? (
        <p className='text-sm'>Valid until {longDate(quote.validUntil)}.</p>
      ) : null}
      {quote.termsText ? (
        <section
          aria-label='Terms'
          className='bg-muted/40 rounded-lg p-3 text-sm whitespace-pre-wrap'
        >
          {quote.termsText}
        </section>
      ) : null}
      {quote.state === 'accepted' ? (
        <p role='status' className='font-medium'>
          You accepted this quote on {longDate(quote.acceptedAt)}.
        </p>
      ) : quote.state === 'expired' ? (
        <p role='status' className='font-medium'>
          This quote expired on {longDate(quote.validUntil)}. Contact {quote.business}.
        </p>
      ) : quote.state === 'declined' ? (
        <p role='status' className='font-medium'>
          You declined this quote. Contact {quote.business} if that was a mistake.
        </p>
      ) : (
        <QuoteDecision token={token} totalMinor={quote.totalMinor} />
      )}
    </PublicShell>
  );
}
