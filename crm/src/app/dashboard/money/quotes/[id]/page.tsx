import { notFound } from 'next/navigation';
import { ModuleOff } from '@/components/money/off';
import { QuoteActions } from '@/components/money/doc-actions';
import { ScheduleCard, ScheduleEditor } from '@/components/money/schedule-card';
import { longDate, usd } from '@/components/money/format';
import { PublicLines } from '@/components/money/public-lines';
import { StatusPill } from '@/components/ui/status-pill';
import { listStages } from '@/server/deals/pipelines';
import { getEnv } from '@/server/env';
import { getSchedule, listSchedules } from '@/server/invoices';
import { moneyPageContext } from '@/server/money/page';
import { getQuote } from '@/server/quotes';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Quote', robots: { index: false, follow: false } };

export default async function QuoteDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, page] = await Promise.all([params, moneyPageContext('quotes')]);
  if (!page.on) return <ModuleOff what='Quotes' />;
  const detail = await getQuote(page.ctx, id).catch(() => null);
  if (!detail) notFound();
  const { quote, lines } = detail;
  const sendEnabled = getEnv().QUOTES_SEND_ENABLED;
  const stages = (await listStages(page.ctx).catch(() => [])).map((s) => ({
    id: s.id,
    name: s.name
  }));
  const schedules = await listSchedules(page.ctx).catch(() => []);
  const mine = schedules.find((s) => s.quoteId === quote.id && s.status !== 'canceled');
  const schedule = mine ? await getSchedule(page.ctx, mine.id) : null;
  return (
    <div className='grid max-w-3xl gap-5'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 className='text-xl font-medium'>
          {quote.number} · {quote.title}
        </h2>
        <StatusPill tone={quote.status === 'accepted' ? 'gain' : 'neutral'}>
          {quote.status.charAt(0).toUpperCase() + quote.status.slice(1)}
        </StatusPill>
      </div>
      {quote.acceptedAt ? (
        <p className='text-sm'>
          Accepted on {longDate(quote.acceptedAt)}. Total {usd(quote.totalMinor)}.
        </p>
      ) : null}
      <PublicLines
        lines={lines.map((l) => ({
          description: l.description,
          quantity: Number(l.quantity),
          unitPriceMinor: l.unitPriceMinor,
          lineTotalMinor: l.lineTotalMinor,
          optional: l.optional
        }))}
        subtotalMinor={quote.subtotalMinor}
        taxMinor={quote.taxMinor}
        taxLabel={quote.taxLabel}
        totalMinor={quote.totalMinor}
      />
      <QuoteActions id={quote.id} status={quote.status} sendEnabled={sendEnabled} />
      {schedule ? (
        <ScheduleCard
          canEdit={page.isOwner}
          stages={stages}
          schedule={{
            id: schedule.schedule.id,
            status: schedule.schedule.status,
            totalMinor: schedule.schedule.totalMinor,
            sumMatches: schedule.sumMatches,
            milestones: schedule.milestones
          }}
        />
      ) : quote.status === 'accepted' ||
        quote.status === 'draft' ||
        quote.status === 'sent' ||
        quote.status === 'viewed' ? (
        <ScheduleEditor
          quoteId={quote.id}
          contactId={quote.contactId}
          totalMinor={quote.totalMinor}
          stages={stages}
        />
      ) : null}
    </div>
  );
}
