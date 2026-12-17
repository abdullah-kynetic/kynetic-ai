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
    <main className='mx-auto grid max-w-2xl gap-6 p-4 pb-28 sm:p-8'>
      <header className='grid gap-1'>
        <p className='text-muted-foreground text-sm'>{business}</p>
        <h1 className='text-2xl font-semibold'>{title}</h1>
      </header>
      {children}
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
