// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import type { ReactNode } from 'react';

/** One column, large type, no staff chrome. The business name leads; nothing else about other customers. */
export function PublicShell({
  business,
  title,
  children
}: {
  business: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <main className='mx-auto max-w-2xl p-3 pb-28 sm:p-8'>
      <div className='bg-card grid gap-6 rounded-xl border p-4 shadow-sm sm:p-8'>
        <header className='grid gap-1 border-b pb-4'>
          <p className='text-muted-foreground text-sm'>{business}</p>
          <h1 className='text-2xl font-semibold'>{title}</h1>
        </header>
        {children}
      </div>
    </main>
  );
}

export function PublicNotice({ title, body }: { title: string; body: string }) {
  return (
    <main className='mx-auto grid max-w-2xl gap-2 p-4 sm:p-8'>
      <h1 className='text-2xl font-semibold'>{title}</h1>
      <p role='status'>{body}</p>
    </main>
  );
}
