'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [
  ['Quotes', '/dashboard/money/quotes'],
  ['Invoices', '/dashboard/money/invoices'],
  ['Overdue reminders', '/dashboard/money/collections'],
  ['Tax', '/dashboard/money/tax']
] as const;

export function MoneyTabs() {
  const pathname = usePathname();
  return (
    <nav
      aria-label='Quotes and invoices pages'
      data-print-hide
      className='flex gap-1 overflow-x-auto border-b'
    >
      {TABS.map(([label, href]) => (
        <Link
          key={href}
          href={href}
          aria-current={pathname.startsWith(href) ? 'page' : undefined}
          className='text-muted-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground focus-visible:ring-ring inline-flex min-h-11 items-center border-b-2 border-transparent px-3 text-sm font-medium whitespace-nowrap focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset'
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
