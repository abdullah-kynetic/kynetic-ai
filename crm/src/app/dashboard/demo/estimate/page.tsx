import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { estimateReactivation, ESTIMATE_DISCLAIMER } from '@/server/demo/sample-remodeling';
import { demoContext } from '../_lib/context';

const INPUTS = { contacts: 800, rate: 0.0075, avgJobCents: 25_000_00 };

export default async function DemoEstimatePage() {
  await demoContext();
  const out = estimateReactivation(INPUTS);
  return (
    <PageContainer
      pageTitle='Reactivation estimate'
      pageDescription='What waking up a past-customer list could be worth, from sample inputs.'
    >
      <section
        aria-labelledby='est-inputs'
        className='bg-card rounded-[var(--radius-card)] border p-4'
      >
        <h2 id='est-inputs' className='text-sm font-medium'>
          Sample inputs
        </h2>
        <dl className='mt-2 grid gap-1 text-sm'>
          <div className='flex justify-between gap-4'>
            <dt>Past contacts</dt>
            <dd className='tabular-nums'>{INPUTS.contacts.toLocaleString('en-US')}</dd>
          </div>
          <div className='flex justify-between gap-4'>
            <dt>Booked-job rate</dt>
            <dd className='tabular-nums'>{(INPUTS.rate * 100).toFixed(2)}%</dd>
          </div>
          <div className='flex justify-between gap-4'>
            <dt>Average job</dt>
            <dd className='tabular-nums'>${(INPUTS.avgJobCents / 100).toLocaleString('en-US')}</dd>
          </div>
        </dl>
      </section>
      <section
        aria-labelledby='est-out'
        className='bg-card mt-4 rounded-[var(--radius-card)] border p-4'
        data-testid='estimate-numbers'
      >
        <h2 id='est-out' className='text-sm font-medium'>
          Estimate
        </h2>
        <p className='mt-2 text-sm'>
          About <span className='font-medium tabular-nums'>{out.jobs} jobs</span>, about{' '}
          <span className='font-medium tabular-nums'>
            ${(out.revenueCents / 100).toLocaleString('en-US')}
          </span>
          .
        </p>
        <p className='mt-2 text-sm' data-testid='estimate-disclaimer'>
          {ESTIMATE_DISCLAIMER}
        </p>
      </section>
    </PageContainer>
  );
}
