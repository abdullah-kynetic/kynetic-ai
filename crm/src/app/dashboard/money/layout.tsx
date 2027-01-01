import Link from 'next/link';
import { HeadingLevelProvider } from '@/components/layout/heading-level';

export default function MoneyLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className='mx-auto flex w-full max-w-5xl min-w-0 flex-1 flex-col gap-5 px-4 pt-2 pb-8 md:px-6 md:pt-4'>
      <header className='space-y-2'>
        <h1 className='text-[22px]/[1.2] font-medium tracking-[-0.01em] md:text-[24px]/[1.2]'>
          Quotes and invoices
        </h1>
        <nav aria-label='Quotes and invoices pages' className='flex gap-1 overflow-x-auto border-b'>
          {[
            ['Quotes', '/dashboard/money/quotes'],
            ['Invoices', '/dashboard/money/invoices'],
            ['Overdue reminders', '/dashboard/money/collections'],
            ['Tax', '/dashboard/money/tax']
          ].map(([label, href]) => (
            <Link
              key={href}
              href={href!}
              className='focus-visible:ring-ring inline-flex min-h-11 items-center whitespace-nowrap px-3 text-sm font-medium focus-visible:ring-2 focus-visible:outline-none'
            >
              {label}
            </Link>
          ))}
        </nav>
      </header>
      <HeadingLevelProvider value='h2'>{children}</HeadingLevelProvider>
    </div>
  );
}
