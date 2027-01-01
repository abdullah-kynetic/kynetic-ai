import type { ReactNode } from 'react';
import { PageHeader } from '@/components/layout/page-header';

/** Settings-scoped presentation; authorization remains in each route. */
export function SettingsPage({
  children,
  pageTitle,
  pageDescription,
  pageAction,
  access = true,
  accessFallback
}: {
  children: ReactNode;
  pageTitle: string;
  pageDescription?: string;
  /** The page's one main action, shown beside the title. */
  pageAction?: ReactNode;
  access?: boolean;
  accessFallback?: ReactNode;
}) {
  return (
    <div className='mx-auto flex w-full max-w-(--content-max,80rem) flex-1 flex-col gap-6 px-4 pt-2 pb-8 md:px-6 md:pt-4'>
      <PageHeader title={pageTitle} description={pageDescription} actions={pageAction} />
      {access ? (
        children
      ) : (
        <div role='status' className='bg-card rounded-xl border p-6 text-sm'>
          {accessFallback ?? 'You do not have access to this page.'}
        </div>
      )}
    </div>
  );
}
