// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import React from 'react';
import { PageHeader } from './page-header';
import { Heading } from '../ui/heading';

function PageSkeleton() {
  return (
    <div
      role='status'
      aria-label='Loading page'
      className='flex flex-1 animate-pulse flex-col gap-4 p-4 motion-reduce:animate-none md:px-6'
    >
      <div className='flex items-center justify-between'>
        <div>
          <div className='bg-muted mb-2 h-8 w-48 rounded' />
          <div className='bg-muted h-4 w-96 max-w-full rounded' />
        </div>
      </div>
      <div className='bg-muted mt-6 h-40 w-full rounded-lg' />
      <div className='bg-muted h-40 w-full rounded-lg' />
    </div>
  );
}

type PageContainerProps = {
  children: React.ReactNode;
  isLoading?: boolean;
  access?: boolean;
  accessFallback?: React.ReactNode;
  pageTitle?: string;
  pageDescription?: string;
  pageHeaderAction?: React.ReactNode;
};

export default function PageContainer({
  children,
  isLoading = false,
  access = true,
  accessFallback,
  pageTitle,
  pageDescription,
  pageHeaderAction,
  redesign = true
}: PageContainerProps & { redesign?: boolean }) {
  if (!access) {
    return (
      <div role='status' className='flex flex-1 items-center justify-center p-4 md:px-6'>
        {accessFallback ?? (
          <div className='text-muted-foreground text-center text-lg'>
            You do not have access to this page.
          </div>
        )}
      </div>
    );
  }

  const content = isLoading ? <PageSkeleton /> : children;

  const hasHeader = pageTitle || pageHeaderAction;

  if (redesign && pageTitle) {
    return (
      <div className='mx-auto flex w-full max-w-(--content-max,80rem) min-w-0 flex-1 flex-col gap-6 px-4 pt-2 pb-8 md:px-6 md:pt-4'>
        <PageHeader title={pageTitle} description={pageDescription} actions={pageHeaderAction} />
        {content}
      </div>
    );
  }

  return (
    <div className='flex flex-1 flex-col px-4 pt-2 pb-4 md:px-6 md:pt-4'>
      {hasHeader && (
        <div className='mb-4 flex items-start justify-between gap-4'>
          <Heading title={pageTitle ?? ''} description={pageDescription ?? ''} />
          {pageHeaderAction && <div className='shrink-0'>{pageHeaderAction}</div>}
        </div>
      )}
      {content}
    </div>
  );
}

export function PortalPageContainer(props: PageContainerProps) {
  return <PageContainer {...props} redesign />;
}
