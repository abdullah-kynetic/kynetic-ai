// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import { initials } from '@/lib/workspaces';
import { cn } from '@/lib/utils';
import Link from 'next/link';

export type ShellUser = { name: string | null; email: string; roleLabel: string };

export type AccountMenuProps = {
  user: ShellUser;
  /** The settings and help pages of the shell the user is in. */
  settingsHref: string;
  helpHref?: string;
  showPersonas?: boolean;
  adminHref?: string;
};

/** Initials tile. There are no user photos in the portal. */
export function UserAvatar({ user, className }: { user: ShellUser; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'bg-secondary text-secondary-foreground flex size-8 shrink-0 items-center justify-center rounded-lg text-xs font-medium',
        className
      )}
    >
      {initials(user.name ?? user.email)}
    </span>
  );
}

/** What both account buttons (top bar and sidebar footer) open. */
export function AccountMenuItems({
  user,
  settingsHref,
  helpHref,
  showPersonas = false,
  adminHref
}: AccountMenuProps) {
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel className='flex items-center gap-2'>
          <UserAvatar user={user} />
          <span className='flex min-w-0 flex-col leading-tight'>
            <span className='text-foreground truncate text-sm font-medium'>
              {user.name ?? user.email}
            </span>
            {user.name && (
              <span className='text-muted-foreground truncate text-xs'>{user.email}</span>
            )}
            <span className='text-muted-foreground text-xs'>{user.roleLabel}</span>
          </span>
        </DropdownMenuLabel>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem
          className='min-h-11'
          render={<Link href={settingsHref} aria-label='Account settings' />}
        >
          <Icons.settings aria-hidden />
          Account settings
        </DropdownMenuItem>
        {helpHref && (
          <DropdownMenuItem
            className='min-h-11'
            render={<Link href={helpHref} aria-label='Help' />}
          >
            <Icons.help aria-hidden />
            Help
          </DropdownMenuItem>
        )}
        {adminHref && (
          <DropdownMenuItem
            className='min-h-11'
            render={<Link href={adminHref} aria-label='Kynetic admin' />}
          >
            <Icons.dashboard aria-hidden />
            Kynetic admin
          </DropdownMenuItem>
        )}
      </DropdownMenuGroup>
      {showPersonas && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel className='text-muted-foreground text-xs'>View as</DropdownMenuLabel>
            {(
              [
                ['admin', 'Kynetic admin'],
                ['va', 'Kynetic support'],
                ['owner', 'Client owner'],
                ['staff', 'Client team member']
              ] as const
            ).map(([key, label]) => (
              <DropdownMenuItem
                key={key}
                className='min-h-11'
                onClick={() => window.location.assign(`/open/${key}`)}
              >
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </>
      )}
    </>
  );
}

export function UserMenu(props: AccountMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant='secondary' size='icon' />}
        aria-label='Account menu'
      >
        <Icons.account />
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='min-w-60'>
        <AccountMenuItems {...props} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
