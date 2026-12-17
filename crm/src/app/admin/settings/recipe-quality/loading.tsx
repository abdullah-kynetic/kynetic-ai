import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Skeleton } from '@/components/ui/skeleton';

export default function Loading() {
  return (
    <PageContainer pageTitle='Recipe quality'>
      <p role='status' className='mb-2 text-sm'>
        Loading recipe quality...
      </p>
      <Skeleton className='h-24 w-full' />
    </PageContainer>
  );
}
