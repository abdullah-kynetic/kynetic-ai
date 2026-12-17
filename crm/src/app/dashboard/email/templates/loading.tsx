import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Skeleton } from '@/components/ui/skeleton';

// SPEC-6-05 section 10 "Loading": a skeleton list.
export default function Loading() {
  return (
    <PageContainer pageTitle='Email templates'>
      <div
        role='status'
        aria-busy='true'
        aria-label='Loading templates'
        className='flex flex-col gap-2'
      >
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className='h-20 w-full' />
        ))}
      </div>
    </PageContainer>
  );
}
