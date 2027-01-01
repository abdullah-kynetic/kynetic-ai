// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import { Icons } from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar
} from '@/components/ui/sidebar';
import { AccountMenuItems, UserAvatar, type AccountMenuProps } from './user-menu';

/** The signed in person at the foot of the sidebar; opens the same account menu as the top bar. */
export function NavUser(props: AccountMenuProps) {
  const { isMobile } = useSidebar();
  const { user } = props;
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size='lg'
                data-user-card=''
                className='border-sidebar-border data-popup-open:bg-sidebar-accent border group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:border-0'
              />
            }
          >
            <UserAvatar user={user} />
            <span className='flex min-w-0 flex-1 flex-col text-left leading-tight group-data-[collapsible=icon]:hidden'>
              <span className='truncate text-sm font-medium'>{user.name ?? user.email}</span>
              <span className='text-muted-foreground truncate text-xs'>{user.roleLabel}</span>
            </span>
            <Icons.chevronsUpDown
              aria-hidden
              className='text-muted-foreground ml-auto group-data-[collapsible=icon]:hidden'
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side={isMobile ? 'top' : 'right'}
            align='end'
            sideOffset={8}
            className='min-w-60'
          >
            <AccountMenuItems {...props} />
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
