// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { buttonVariants } from '@/components/ui/button';
import { StatusPill, type Tone } from '@/components/ui/status-pill';

export { StatusPill, type Tone };

/**
 * One block: the heading is a direct child so the block reads as one region. The way to the list sits
 * beside the heading; only the block that matters most carries the primary button.
 */
export function TodayBlock({
  title,
  action,
  children
}: {
  title: string;
  action?: { href: string; label: string; primary?: boolean };
  children: ReactNode;
}) {
  const id = `today-${title.toLowerCase().replaceAll(' ', '-')}`;
  return (
    <section
      className='bg-card text-card-foreground grid grid-cols-[1fr_auto] content-start items-center gap-x-3 gap-y-3 rounded-[var(--radius-card)] border p-4 sm:p-5'
      aria-labelledby={id}
    >
      <h2 id={id} className={`text-base font-medium ${action ? '' : 'col-span-2'}`}>
        {title}
      </h2>
      {action ? (
        <Link
          href={action.href}
          className={buttonVariants({ variant: action.primary ? 'default' : 'outline' })}
        >
          {action.label}
        </Link>
      ) : null}
      <div className='col-span-2 min-w-0'>{children}</div>
    </section>
  );
}

export function NothingNeedsYou() {
  return (
    <p className='text-muted-foreground flex items-center gap-2 text-sm'>
      <StatusPill tone='gain'>Clear</StatusPill>
      Nothing needs you.
    </p>
  );
}

export function TodayLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className='inline-flex min-h-11 items-center underline underline-offset-4 md:min-h-0'
    >
      {children}
    </Link>
  );
}
