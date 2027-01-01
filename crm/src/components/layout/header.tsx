import React from 'react';
import { personaSwitchingEnabled } from '@/server/auth/open-mode';
import { SidebarTrigger } from '../ui/sidebar';
import { Separator } from '../ui/separator';
import { Breadcrumbs } from '../breadcrumbs';
import { UserMenu, type ShellUser } from './user-menu';
import { NotificationBell } from '../notifications/notification-bell';
import { ThemeModeToggle } from '../themes/theme-mode-toggle';

export default function Header({ user, adminHref }: { user: ShellUser; adminHref?: string }) {
  return (
    <header className='bg-background sticky top-(--view-as-h,0px) z-20 flex h-16 shrink-0 items-center justify-between gap-2 border-b md:h-14'>
      <div className='flex min-w-0 items-center gap-2 pl-4 sm:pr-4'>
        <SidebarTrigger className='-ml-1' size='icon' />
        <Separator orientation='vertical' className='mr-2 h-4 data-vertical:self-center' />
        <Breadcrumbs />
      </div>

      <div className='flex shrink-0 items-center gap-1 pr-2 sm:gap-2 sm:px-4'>
        <NotificationBell />
        <ThemeModeToggle />
        <UserMenu user={user} showPersonas={personaSwitchingEnabled()} adminHref={adminHref} />
      </div>
    </header>
  );
}
