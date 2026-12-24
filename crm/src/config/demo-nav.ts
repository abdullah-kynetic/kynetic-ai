import type { NavGroup } from '@/types';

/** Extra sidebar group for the two sample demo tenants only (S1-03 to S1-06). */
export const demoNavGroup: NavGroup = {
  label: 'Demo screens',
  items: [
    { title: 'New web lead', url: '/dashboard/demo/lead', icon: 'teams', items: [] },
    { title: 'Quote follow-up', url: '/dashboard/demo/followups', icon: 'kanban', items: [] },
    { title: 'Reactivation', url: '/dashboard/demo/reactivation', icon: 'phone', items: [] },
    { title: 'Reactivation estimate', url: '/dashboard/demo/estimate', icon: 'billing', items: [] },
    { title: 'The audit numbers', url: '/dashboard/demo/audit', icon: 'post', items: [] },
    { title: 'Public-info audit', url: '/dashboard/demo/audit-board', icon: 'search', items: [] },
    { title: 'The five systems', url: '/dashboard/demo/systems', icon: 'dashboard', items: [] }
  ]
};
