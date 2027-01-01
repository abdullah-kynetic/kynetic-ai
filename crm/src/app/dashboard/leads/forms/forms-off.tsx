import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { EmptyState } from '@/components/ui/states';
import Link from 'next/link';

// SPEC-5-01 section 10, module off.
export function FormsOff() {
  return (
    <PageContainer pageTitle='Forms'>
      <EmptyState
        title='Forms are not enabled for this account'
        description='Ask Kynetic to turn on lead forms for your business.'
        action={
          <Link className='text-primary-text underline' href='/dashboard/help'>
            Contact Kynetic
          </Link>
        }
      />
    </PageContainer>
  );
}
