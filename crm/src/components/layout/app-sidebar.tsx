// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarRail,
  useSidebar
} from '@/components/ui/sidebar';
import { navGroups as clientNavGroups } from '@/config/nav-config';
import type { NavGroup as NavGroupConfig } from '@/types';
import { useFilteredNavGroups } from '@/hooks/use-nav';
import { NavGroup, sidebarGroups } from './nav-group';
import { NavUser } from './nav-user';
import type { AccountMenuProps } from './user-menu';

/** On a phone the sidebar is a drawer: following a link in it closes it. */
function useCloseDrawerOnNavigation() {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile]);
}

export default function AppSidebar({
  workspace,
  groups = clientNavGroups,
  role,
  account,
  collapsible = true
}: {
  /** Static card for client users, the switcher for admins (rendered by the layout). */
  workspace: React.ReactNode;
  account: AccountMenuProps;
  /** The signed-in role, so owner-only entries hide for everyone else. */
  role?: string;
  /** Defaults to the client portal registry; the admin shell passes its own (M8a-01). */
  groups?: NavGroupConfig[];
  /** Staff only (D3): whether the desktop sidebar can be collapsed by dragging or clicking its edge. */
  collapsible?: boolean;
}) {
  const filteredGroups = sidebarGroups(useFilteredNavGroups(groups, role));
  useCloseDrawerOnNavigation();

  return (
    <Sidebar collapsible='icon'>
      <nav aria-label='Main' className='flex min-h-0 flex-1 flex-col'>
        <SidebarHeader className='gap-3 p-3 group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:px-2'>
          <Link
            href='/'
            aria-label='Kynetic AI'
            className='focus-visible:ring-sidebar-ring flex min-h-11 items-center rounded-md px-1 focus-visible:ring-2 focus-visible:outline-none group-data-[collapsible=icon]:min-w-11 group-data-[collapsible=icon]:justify-center'
          >
            {/* eslint-disable @next/next/no-img-element -- static brand SVGs */}
            <img
              src='/brand/wordmark-cream.svg'
              alt=''
              className='h-4 w-auto group-data-[collapsible=icon]:hidden'
            />
            <img
              src='/brand/k-orange.svg'
              alt=''
              className='hidden size-6 group-data-[collapsible=icon]:block'
            />
            {/* eslint-enable @next/next/no-img-element */}
          </Link>
          {workspace}
        </SidebarHeader>
        <SidebarContent className='overflow-x-hidden'>
          {filteredGroups.map((group) => (
            <NavGroup key={group.label || 'ungrouped'} group={group} />
          ))}
        </SidebarContent>
        <SidebarFooter className='p-3 group-data-[collapsible=icon]:px-2'>
          <NavUser {...account} />
        </SidebarFooter>
      </nav>
      {collapsible && <SidebarRail />}
    </Sidebar>
  );
}
