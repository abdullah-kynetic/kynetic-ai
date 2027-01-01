// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem
} from '@/components/ui/sidebar';
import type { NavGroup as NavGroupConfig, NavItem } from '@/types';
import { Icons } from '../icons';

// DESIGN_SYSTEM "Shell chrome": the active item has a 3 px brand marker on the left and a tinted
// surface. 44 px targets, also when the sidebar is collapsed to icons.
export const SIDEBAR_ITEM_CLASS =
  'relative h-11 rounded-lg group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:p-3.5! data-active:bg-sidebar-accent data-active:text-sidebar-accent-foreground data-active:before:bg-sidebar-primary data-active:before:absolute data-active:before:inset-y-1.5 data-active:before:left-0 data-active:before:w-[3px] data-active:before:rounded-r-full data-active:[&>svg]:text-sidebar-primary';

// Areas that are about the account rather than the business sit in their own group at the end.
const ACCOUNT_AREA = /\/(settings|help)$/;

/**
 * The sidebar groups: the nav groups as configured (from config/area-nav.ts), with Settings and Help
 * moved into a closing "Account" group. Every item stays, in the same order.
 */
export function sidebarGroups(groups: NavGroupConfig[]): NavGroupConfig[] {
  const account = groups.flatMap((g) => g.items).filter((item) => ACCOUNT_AREA.test(item.url));
  const main = groups
    .map((g) => ({ ...g, items: g.items.filter((item) => !ACCOUNT_AREA.test(item.url)) }))
    .filter((g) => g.items.length > 0);
  return account.length ? [...main, { label: 'Account', items: account }] : main;
}

function NavLink({ item }: { item: NavItem }) {
  const pathname = usePathname();
  const Icon = item.icon ? Icons[item.icon] : Icons.logo;
  // An area stays active on its sub-pages. The two home pages would otherwise match everything.
  const active =
    pathname === item.url ||
    (item.url !== '/admin' && item.url !== '/dashboard' && pathname.startsWith(`${item.url}/`));
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        render={
          <Link
            href={item.url}
            aria-label={item.title}
            aria-current={pathname === item.url ? 'page' : active ? 'true' : undefined}
          />
        }
        tooltip={item.title}
        isActive={active}
        className={SIDEBAR_ITEM_CLASS}
      >
        <Icon />
        <span>{item.title}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function NavGroup({ group }: { group: NavGroupConfig }) {
  return (
    <SidebarGroup className='py-1 group-data-[collapsible=icon]:px-2'>
      {group.label && <SidebarGroupLabel>{group.label}</SidebarGroupLabel>}
      <SidebarMenu>
        {group.items.map((item) => (
          <NavLink key={item.url} item={item} />
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}
