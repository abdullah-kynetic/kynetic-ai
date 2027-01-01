// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import React from 'react';
import { personaSwitchingEnabled } from '@/server/auth/open-mode';
import { SidebarTrigger } from '../ui/sidebar';
import { Separator } from '../ui/separator';
import { Breadcrumbs } from '../breadcrumbs';
import { UserMenu, type AccountMenuProps } from './user-menu';
import { LayoutControls } from './layout-controls';
import { SearchTrigger } from './search-trigger';
import { NotificationBell } from '../notifications/notification-bell';
import { ThemeModeToggle } from '../themes/theme-mode-toggle';
import { cn } from '@/lib/utils';

export default function Header({
  account,
  layoutControls = false
}: {
  account: AccountMenuProps;
  /** Staff only (D3). Without it the sidebar cannot be collapsed and content stays centered. */
  layoutControls?: boolean;
}) {
  return (
    <header className='bg-background sticky top-(--view-as-h,0px) z-20 flex h-16 shrink-0 items-center justify-between gap-2 border-b md:h-14'>
      <div className='flex min-w-0 items-center gap-1 pl-2 sm:gap-2 sm:pl-4'>
        {/* On a phone this opens the drawer, which is navigation, so everyone has it there. */}
        <SidebarTrigger className={cn(!layoutControls && 'md:hidden')} size='icon' />
        {layoutControls && (
          <Separator
            orientation='vertical'
            className='hidden h-4 data-vertical:self-center sm:block'
          />
        )}
        <SearchTrigger />
        <Breadcrumbs />
      </div>

      <div className='flex shrink-0 items-center gap-1 pr-2 sm:gap-2 sm:pr-4'>
        <NotificationBell />
        <ThemeModeToggle />
        {layoutControls && <LayoutControls />}
        <UserMenu {...account} showPersonas={personaSwitchingEnabled()} />
      </div>
    </header>
  );
}
