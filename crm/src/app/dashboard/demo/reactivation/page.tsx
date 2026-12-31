import { NotSentBadge } from '@/components/demo/not-sent-badge';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Button } from '@/components/ui/button';
import { getReactivationPreview } from '@/server/demo/views';
import { demoContext } from '../_lib/context';

const stat = (label: string, value: number) => (
  <div className='bg-card rounded-[var(--radius-card)] border p-4'>
    <p className='text-muted-foreground text-sm'>{label}</p>
    <p className='mt-1 text-2xl font-medium tabular-nums'>{value.toLocaleString('en-US')}</p>
  </div>
);

export const dynamic = 'force-dynamic';

export default async function DemoReactivationPage() {
  const { ctx, businessName } = await demoContext();
  const p = await getReactivationPreview(ctx, { businessName });
  return (
    <PageContainer
      pageTitle='Reactivation'
      pageDescription='A preview of the audience and the message. Nothing is launched from this screen.'
    >
      <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
        {stat('Past contacts in the list', p.requested)}
        {stat('Past customers', p.pastCustomers)}
        {stat('Past leads', p.pastLeads)}
        {stat('Eligible after the consent check', p.eligible)}
      </div>
      <p className='text-muted-foreground mt-3 text-sm'>
        {p.blocked.toLocaleString('en-US')} contacts have no written consent on file and would be
        skipped.
      </p>
      <section
        aria-labelledby='preview-message'
        className='bg-card mt-4 rounded-[var(--radius-card)] border p-4'
      >
        <div className='flex items-center gap-2'>
          <h2 id='preview-message' className='text-sm font-medium'>
            Message preview
          </h2>
          <NotSentBadge />
        </div>
        <p className='mt-2 text-sm' data-testid='reactivation-message'>
          {p.message}
        </p>
      </section>
      <div className='mt-4'>
        <Button type='button' disabled aria-disabled='true' className='min-h-11'>
          Launch
        </Button>
        <p className='text-muted-foreground mt-2 text-xs'>
          Launch is switched off on the sample business. Sending is off.
        </p>
      </div>
    </PageContainer>
  );
}
