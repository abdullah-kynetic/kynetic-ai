/** Area navigation is the single map for sidebar destinations and in-page tabs. */
export type AreaTab = { label: string; href: string };
export type Area = {
  title: string;
  href: string;
  icon: 'dashboard' | 'teams' | 'kanban' | 'billing' | 'settings' | 'help' | 'phone' | 'calendar';
  description: string;
  tabs: readonly AreaTab[];
  adminOnly?: boolean;
};

export const adminAreas: readonly Area[] = [
  {
    title: 'Today',
    href: '/admin',
    icon: 'dashboard',
    description: 'The work that needs attention today',
    tabs: []
  },
  {
    title: 'Clients',
    href: '/admin/clients',
    icon: 'teams',
    description: 'Client lifecycle and operations',
    tabs: [
      { label: 'Board', href: '/admin/clients' },
      { label: 'Live', href: '/admin/clients/live' },
      { label: 'Demo', href: '/admin/clients/demo' },
      { label: 'Churned', href: '/admin/clients/churned' },
      { label: 'Archived', href: '/admin/clients/archived' },
      { label: 'Operations', href: '/admin/clients/operations' },
      { label: 'Health', href: '/admin/clients/health' },
      { label: 'DB size', href: '/admin/clients/db-size' },
      { label: 'Cost', href: '/admin/clients/cost' }
    ]
  },
  {
    title: 'Prospecting',
    href: '/admin/prospecting',
    icon: 'teams',
    description: 'From new prospects to qualified leads',
    adminOnly: true,
    tabs: [
      { label: 'Funnel', href: '/admin/prospecting' },
      { label: 'Scraped leads', href: '/admin/prospecting/scraped' },
      { label: 'Half-enriched', href: '/admin/prospecting/half-enriched' },
      { label: 'Fully enriched', href: '/admin/prospecting/fully-enriched' },
      { label: 'Campaigns', href: '/admin/prospecting/campaigns' },
      { label: 'Human dialer', href: '/admin/prospecting/dialer' }
    ]
  },
  {
    title: 'Sales',
    href: '/admin/sales',
    icon: 'kanban',
    description: 'Everyone in contact, from audit to live',
    adminOnly: true,
    tabs: [
      { label: 'Pipeline', href: '/admin/sales' },
      { label: 'Leads', href: '/admin/sales/leads' },
      { label: 'Old stages', href: '/admin/sales/stages' },
      { label: 'Inbox', href: '/admin/sales/inbox' },
      { label: 'Compose', href: '/admin/sales/compose' },
      { label: 'Free audits', href: '/admin/sales/audits' },
      { label: 'Proposals', href: '/admin/sales/proposals' },
      { label: 'Contracts', href: '/admin/sales/contracts' }
    ]
  },
  {
    title: 'Money',
    href: '/admin/money',
    icon: 'billing',
    description: 'Revenue, cash collection and invoices',
    adminOnly: true,
    tabs: [
      { label: 'Overview', href: '/admin/money' },
      { label: 'Finance', href: '/admin/money/finance' },
      { label: 'Billing', href: '/admin/money/billing' },
      { label: 'Invoices', href: '/admin/money/invoices' },
      { label: 'Usage', href: '/admin/money/usage' },
      { label: 'Rebilling', href: '/admin/money/rebilling' }
    ]
  },
  {
    title: 'Settings',
    href: '/admin/settings',
    icon: 'settings',
    description: 'Account, team, integrations and system tools',
    tabs: [
      { label: 'Account', href: '/admin/settings' },
      { label: 'Team', href: '/admin/settings/team' },
      { label: 'Integrations', href: '/admin/settings/integrations' },
      { label: 'Build', href: '/admin/settings/build' },
      { label: 'System', href: '/admin/settings/system' },
      { label: 'Recipe quality', href: '/admin/settings/recipe-quality' },
      { label: 'Pricing', href: '/admin/settings/pricing' }
    ]
  }
];

/**
 * Command Center (admin only, behind COMMAND_CENTER_ENABLED). Kept out of `adminAreas` so the numbered
 * entries other layouts use do not shift. The admin layout drops it from the sidebar while the flag is off.
 */
export const commandCenterArea: Area = {
  title: 'Command Center',
  href: '/admin/command-center',
  icon: 'kanban',
  description: 'Your tasks, repeating work, key numbers and agent access',
  adminOnly: true,
  tabs: [
    { label: 'Overview', href: '/admin/command-center' },
    { label: 'Repeating', href: '/admin/command-center/repeating' },
    { label: 'History', href: '/admin/command-center/history' },
    { label: 'Agents', href: '/admin/command-center/agents' }
  ]
};

/** VA support area; admin-only business areas remain hidden from VA navigation. */
export const vaHelpArea: Area = {
  title: 'Help',
  href: '/admin/help',
  icon: 'help',
  description: 'Client support and system requests',
  tabs: [
    { label: 'Support', href: '/admin/help' },
    { label: 'System requests', href: '/admin/help/system-requests' }
  ]
};

export const clientAreas: readonly Area[] = [
  {
    title: 'Dashboard',
    href: '/dashboard',
    icon: 'dashboard',
    description: 'Your business at a glance',
    tabs: []
  },
  {
    title: 'Leads',
    href: '/dashboard/leads',
    icon: 'teams',
    description: 'Contacts, deals and tasks',
    tabs: [
      { label: 'Overview', href: '/dashboard/leads' },
      { label: 'Contacts', href: '/dashboard/leads/contacts' },
      { label: 'Pipeline', href: '/dashboard/leads/pipeline' },
      { label: 'Import', href: '/dashboard/leads/import' },
      { label: 'Companies', href: '/dashboard/leads/companies' },
      { label: 'Tasks', href: '/dashboard/leads/tasks' },
      { label: 'Forms', href: '/dashboard/leads/forms' }
    ]
  },
  {
    title: 'Calls & Bookings',
    href: '/dashboard/bookings',
    icon: 'phone',
    description: 'Calls, appointments and messages',
    tabs: [
      { label: 'Overview', href: '/dashboard/bookings' },
      { label: 'Calls', href: '/dashboard/bookings/calls' },
      { label: 'Appointments', href: '/dashboard/bookings/appointments' },
      { label: 'Messages', href: '/dashboard/bookings/messages' }
    ]
  },
  {
    title: 'Reputation',
    href: '/dashboard/reputation',
    icon: 'kanban',
    description: 'Reviews, referrals and online presence',
    tabs: [
      { label: 'Overview', href: '/dashboard/reputation' },
      { label: 'Reviews', href: '/dashboard/reputation/reviews' },
      { label: 'Referrals', href: '/dashboard/reputation/referrals' },
      { label: 'Referral requests', href: '/dashboard/reputation/referral-requests' },
      { label: 'Online presence', href: '/dashboard/reputation/presence' }
    ]
  },
  {
    title: 'Settings',
    href: '/dashboard/settings',
    icon: 'settings',
    description: 'Your account and system preferences',
    tabs: [
      { label: 'Account', href: '/dashboard/settings' },
      { label: 'Team', href: '/dashboard/settings/team' },
      { label: 'Branding', href: '/dashboard/settings/branding' },
      { label: 'Pipeline', href: '/dashboard/settings/pipeline' },
      { label: 'Tags', href: '/dashboard/settings/tags' },
      { label: 'Booking', href: '/dashboard/settings/booking' },
      { label: 'Notifications', href: '/dashboard/settings/notifications' },
      { label: 'Automations', href: '/dashboard/settings/automations' },
      { label: 'Custom fields', href: '/dashboard/settings/custom-fields' },
      { label: 'Alex', href: '/dashboard/settings/alex' },
      { label: 'Call recording', href: '/dashboard/settings/recording' },
      { label: 'Email sending', href: '/dashboard/settings/email' },
      { label: 'AI runs', href: '/dashboard/settings/ai-runs' },
      { label: 'Connected tools', href: '/dashboard/settings/tools' },
      { label: 'My systems', href: '/dashboard/settings/systems' }
    ]
  },
  {
    title: 'Help',
    href: '/dashboard/help',
    icon: 'help',
    description: 'Support, documents and reports',
    tabs: [
      { label: 'Support', href: '/dashboard/help' },
      { label: 'Documents', href: '/dashboard/help/documents' },
      { label: 'Reports', href: '/dashboard/help/reports' },
      { label: 'Usage', href: '/dashboard/help/usage' },
      { label: 'Notifications', href: '/dashboard/help/notifications' }
    ]
  }
];

/**
 * Shop module (shop_ops) areas. Help, and Settings with its account tabs, stay the standard client
 * areas. A shop adds Connections as one more Settings tab. Hrefs are the first tab of each area.
 */
export const SHOP_BASE = '/dashboard/shop';

export const shopAreas: readonly Area[] = [
  {
    title: 'Today',
    href: `${SHOP_BASE}/today`,
    icon: 'dashboard',
    description: 'What needs doing in the shop today',
    tabs: []
  },
  {
    title: 'Front desk',
    href: `${SHOP_BASE}/leads`,
    icon: 'phone',
    description: 'Leads, calls and the calendar',
    tabs: [
      { label: 'Leads', href: `${SHOP_BASE}/leads` },
      { label: 'Calls and texts', href: `${SHOP_BASE}/calls` },
      { label: 'Calendar', href: `${SHOP_BASE}/calendar` }
    ]
  },
  {
    title: 'Shop floor',
    href: `${SHOP_BASE}/jobs`,
    icon: 'kanban',
    description: 'Jobs, quotes, insurance and the team',
    tabs: [
      { label: 'Jobs board', href: `${SHOP_BASE}/jobs` },
      { label: 'Quotes', href: `${SHOP_BASE}/quotes` },
      { label: 'Insurance', href: `${SHOP_BASE}/insurance` },
      { label: 'Team', href: `${SHOP_BASE}/team` }
    ]
  },
  {
    title: 'Money',
    href: `${SHOP_BASE}/report`,
    icon: 'billing',
    description: 'The weekly report and money in and out',
    tabs: [
      { label: 'Weekly report', href: `${SHOP_BASE}/report` },
      { label: 'Money in and out', href: `${SHOP_BASE}/money` }
    ]
  },
  {
    title: 'Customers',
    href: `${SHOP_BASE}/customers`,
    icon: 'teams',
    description: 'Customers, reviews and being found',
    tabs: [
      { label: 'Customers', href: `${SHOP_BASE}/customers` },
      { label: 'Reviews', href: `${SHOP_BASE}/reviews` },
      { label: 'Get found', href: `${SHOP_BASE}/found` },
      { label: 'Referrals', href: `${SHOP_BASE}/referrals` }
    ]
  }
];

/** Where the shop Connections list lives, as a tab of Settings. */
export const SHOP_CONNECTIONS_HREF = '/dashboard/settings/connections';

/** Settings for a client. A shop sees the same tabs plus Connections. */
export const DOMAINS_HREF = '/dashboard/settings/domains';

/** Settings tabs for a client: Connections with shop_ops, Domains with custom_domains (SPEC-7-05). */
export function clientSettingsArea(shopOps: boolean, domains = false): Area {
  const base = clientAreas.find((a) => a.title === 'Settings')!;
  if (!shopOps && !domains) return base;
  return {
    ...base,
    tabs: [
      ...base.tabs,
      ...(shopOps ? [{ label: 'Connections', href: SHOP_CONNECTIONS_HREF }] : []),
      ...(domains ? [{ label: 'Domains', href: DOMAINS_HREF }] : [])
    ]
  };
}

export const SEO_HREF = '/dashboard/reputation/seo';

/** Reputation tabs for a client: SEO appears with the seo module (SPEC-SEO). */
export function clientReputationArea(seo: boolean): Area {
  const base = clientAreas.find((a) => a.title === 'Reputation')!;
  if (!seo) return base;
  return { ...base, tabs: [...base.tabs, { label: 'SEO', href: SEO_HREF }] };
}
