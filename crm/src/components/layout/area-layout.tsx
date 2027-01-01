'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import type { Area, AreaTab } from '@/config/area-nav';
import { HeadingLevelProvider } from './heading-level';

/** Shared frame for an area dashboard and all of its sub-pages. */
export function AreaLayout({
  area,
  children,
  detailPattern
}: {
  area: Area;
  children: ReactNode;
  /** Regex source for pages that bring their own header and tabs (a record page). The area title and tabs hide there. */
  detailPattern?: string;
}) {
  const pathname = usePathname();
  const onDetail = detailPattern ? new RegExp(detailPattern).test(pathname) : false;
  const isSelected = (tab: AreaTab) =>
    pathname === tab.href ||
    (area.href === '/dashboard/settings' &&
      tab.href === area.href &&
      pathname === '/dashboard/settings/business') ||
    (tab.href !== area.href && pathname.startsWith(`${tab.href}/`));
  const moreTabs = area.tabs.filter((tab) => tab.more);
  const currentMore = moreTabs.find(isSelected);
  const shownTabs = area.tabs.filter((tab) => !tab.more || tab === currentMore);
  const menuTabs = moreTabs.filter((tab) => tab !== currentMore);
  const tabClass = (selected: boolean) =>
    `focus-visible:ring-ring inline-flex min-h-11 items-center whitespace-nowrap rounded-t-md px-3 text-sm font-medium ds:px-2 focus-visible:ring-2 focus-visible:outline-none ${selected ? 'border-primary text-foreground border-b-2' : 'text-muted-foreground hover:text-foreground'}`;
  return (
    <div className='mx-auto flex w-full max-w-7xl min-w-0 flex-1 flex-col gap-5 px-4 pt-2 pb-8 md:px-6 md:pt-4 ds:mx-0 ds:max-w-none ds:gap-2 ds:px-3 ds:pt-3 ds:pb-3 md:ds:px-3 md:ds:pt-3'>
      <header className={onDetail ? 'sr-only' : 'space-y-2 ds:space-y-0'}>
        <h1 className='text-[22px]/[1.2] font-medium tracking-[-0.01em] md:text-[24px]/[1.2]'>
          {area.title}
        </h1>
        <p className='text-muted-foreground text-sm ds:text-[13px]'>{area.description}</p>
      </header>
      {area.tabs.length > 0 && !onDetail && (
        <nav
          aria-label={`${area.title} pages`}
          className={`-mx-4 border-b px-4 md:mx-0 md:px-0 ds:mx-0 ds:px-0 ${moreTabs.length > 0 ? '' : 'overflow-x-auto'}`}
        >
          <div className='flex min-w-max gap-1'>
            {shownTabs.map((tab) => {
              const selected = isSelected(tab);
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  aria-current={selected ? 'page' : undefined}
                  className={tabClass(selected)}
                >
                  {tab.label}
                </Link>
              );
            })}
            {menuTabs.length > 0 && (
              <details className='relative'>
                <summary
                  className={`${tabClass(false)} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}
                >
                  More
                </summary>
                <div className='bg-popover absolute left-0 z-20 mt-1 grid min-w-40 gap-0.5 rounded-lg border p-1 shadow-[var(--shadow-popover)]'>
                  {menuTabs.map((tab) => (
                    <Link
                      key={tab.href}
                      href={tab.href}
                      className='hover:bg-muted inline-flex min-h-11 items-center rounded-md px-3 text-sm ds:min-h-7 ds:px-2'
                    >
                      {tab.label}
                    </Link>
                  ))}
                </div>
              </details>
            )}
          </div>
        </nav>
      )}
      <div className='min-w-0 [&>div.mx-auto]:px-0 [&>div.mx-auto]:pt-0 [&>div.mx-auto]:pb-0 ds:[&>div.mx-auto]:mx-0 ds:[&>div.mx-auto]:max-w-none'>
        <HeadingLevelProvider value='h2'>{children}</HeadingLevelProvider>
      </div>
    </div>
  );
}
