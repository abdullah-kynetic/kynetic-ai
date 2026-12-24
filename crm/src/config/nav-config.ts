import type { NavGroup } from '@/types';
import { adminAreas, clientAreas, commandCenterArea, vaHelpArea } from './area-nav';

/** One sidebar entry per business area. Sub-pages live in each area's horizontal tabs. */
export const navGroups: NavGroup[] = [
  {
    label: 'Workspace',
    items: clientAreas.map((area) => ({
      title: area.title,
      url: area.href,
      icon: area.icon,
      items: []
    }))
  }
];

export const adminNavGroups: NavGroup[] = [
  {
    label: 'Business',
    items: [
      ...adminAreas.map((area) => ({
        title: area.title,
        url: area.href,
        icon: area.icon,
        access: area.adminOnly ? { role: 'admin' } : undefined,
        items: []
      })),
      {
        title: vaHelpArea.title,
        url: vaHelpArea.href,
        icon: vaHelpArea.icon,
        access: { role: 'va' },
        items: []
      }
    ]
  }
];

/** The way into the admin side from the client shell. Only Kynetic staff are given this group. */
export const adminEntryGroup: NavGroup = {
  label: 'Kynetic',
  items: [
    {
      title: 'Admin',
      url: '/admin',
      icon: 'settings',
      isActive: false,
      shortcut: ['a', 'd'],
      items: []
    }
  ]
};

/**
 * The Command Center entry, placed after Today. Added by the admin layout only while COMMAND_CENTER_ENABLED
 * is on and only for the admin role, so the standard admin menu is unchanged while the flag is off.
 */
export function withCommandCenterNav(groups: NavGroup[]): NavGroup[] {
  return groups.map((group) => {
    const at = group.items.findIndex((item) => item.url === adminAreas[0]!.href);
    if (at === -1) return group;
    const items = [...group.items];
    items.splice(at + 1, 0, {
      title: commandCenterArea.title,
      url: commandCenterArea.href,
      icon: commandCenterArea.icon,
      access: { role: 'admin' },
      items: []
    });
    return { ...group, items };
  });
}
