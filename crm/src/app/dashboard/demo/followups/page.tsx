import { NotSentBadge } from '@/components/demo/not-sent-badge';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getQuoteFollowUps } from '@/server/demo/views';
import { stopFollowUpAction } from '../actions';
import { demoContext } from '../_lib/context';

export const dynamic = 'force-dynamic';

const money = (cents: number | null) =>
  cents == null ? '' : `$${Math.round(cents / 100).toLocaleString('en-US')}`;
const days = (minutes: number) => `day ${Math.round(minutes / 1440)}`;
const STATUS: Record<string, string> = {
  active: 'Following up',
  completed: 'All steps done',
  stopped_reply: 'Stopped: the homeowner replied',
  stopped_booked: 'Stopped: a consultation was booked',
  stopped_won_lost: 'Stopped: the job was won or lost',
  stopped_manual: 'Stopped by you'
};

export default async function DemoFollowUpsPage() {
  const { ctx } = await demoContext();
  const runs = await getQuoteFollowUps(ctx);
  return (
    <PageContainer
      pageTitle='Quote follow-up'
      pageDescription='Every open quote gets a schedule. It stops when the homeowner replies, or when you press Stop.'
    >
      {runs.length === 0 ? (
        <p className='text-muted-foreground text-sm'>No follow-ups running.</p>
      ) : (
        <ul className='grid gap-3' aria-label='Follow-up runs'>
          {runs.map((r) => (
            <li
              key={r.id}
              data-testid='follow-up-run'
              className='bg-card rounded-[var(--radius-card)] border p-4'
            >
              <div className='flex flex-wrap items-start justify-between gap-2'>
                <div className='min-w-0'>
                  <p className='text-sm font-medium'>
                    {r.customerName}
                    {r.valueCents ? (
                      <span className='text-muted-foreground'> · {money(r.valueCents)}</span>
                    ) : null}
                  </p>
                  {r.dealTitle ? (
                    <p className='text-muted-foreground text-xs'>{r.dealTitle}</p>
                  ) : null}
                  <p className='text-muted-foreground mt-1 text-xs'>
                    {STATUS[r.status] ?? r.status}
                  </p>
                </div>
                {r.stoppable ? (
                  <form action={stopFollowUpAction}>
                    <input type='hidden' name='runId' value={r.id} />
                    <Button type='submit' variant='outline' className='min-h-11'>
                      Stop
                    </Button>
                  </form>
                ) : null}
              </div>
              <ol className='mt-3 grid gap-2'>
                {r.steps.map((s) => (
                  <li key={s.position} className='flex flex-wrap items-start gap-2 text-sm'>
                    <Badge
                      variant={
                        s.state === 'sent' ? 'default' : s.state === 'next' ? 'info' : 'outline'
                      }
                    >
                      {s.state === 'sent' ? 'Sent' : s.state === 'next' ? 'Next' : 'Pending'}
                    </Badge>
                    <NotSentBadge />
                    <span className='min-w-0 flex-1'>
                      <span className='font-medium'>{days(s.delayMinutes)}.</span> {s.body}
                    </span>
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ul>
      )}
    </PageContainer>
  );
}
