import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Skeleton } from '@/components/ui/skeleton';

// SPEC-6-02 section 10 "Loading": a skeleton table.
export default function Loading() {
  return (
    <PageContainer pageTitle='Broadcasts'>
      <div
        role='status'
        aria-busy='true'
        aria-label='Loading broadcasts'
        className='flex flex-col gap-2'
      >
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className='h-11 w-full' />
        ))}
      </div>
    </PageContainer>
  );
}
