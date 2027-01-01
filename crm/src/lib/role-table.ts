// The read only "who can do what" table (Part 7 of docs/saas/studio-admin-hq). Rows come from the
// permission matrix and every cell is asked of `can()`, so the table cannot drift from the rule the
// server enforces. Only the wording lives here. Pure: no database.
import type { ModuleNeed } from '@/server/modules/keys';
import { can, MATRIX, type Action, type Actor } from '@/server/auth/permissions';

export type RoleKey = 'admin' | 'va' | 'owner' | 'staff';
export type Access = 'yes' | 'no' | 'toggle' | 'view_as' | 'view_as_write';

export const ROLE_LABEL: Record<RoleKey, string> = {
  admin: 'Kynetic admin',
  va: 'Kynetic VA',
  owner: 'Owner',
  staff: 'Staff'
};

export const ACCESS_LABEL: Record<Access, string> = {
  yes: 'Yes',
  no: 'No',
  toggle: 'If the owner allows it',
  view_as: 'Only in view as',
  view_as_write: 'Only in view as, editing on'
};

const GROUPS = [
  'Leads and records',
  'Calls and Alex',
  'Money and approvals',
  'Automations',
  'Team and settings',
  'Agency'
] as const;
type Group = (typeof GROUPS)[number];

type Wording = { group: Group; label: string; needs?: ModuleNeed; note?: string };

const CRM_FULL: ModuleNeed = { module: 'crm', level: 'full' };
const ALEX: ModuleNeed = { module: 'alex_core' };
const INVOICES: ModuleNeed = { module: 'invoices' };

// A Record over Action, so a new permission does not compile until it is worded here.
const WORDING: Record<Action, Wording> = {
  'tenant_data.read': { group: 'Leads and records', label: 'See leads, contacts and records' },
  'tenant_data.write': {
    group: 'Leads and records',
    label: 'Add and change contacts, deals, tasks and other records'
  },
  'bulk.edit': {
    group: 'Leads and records',
    label: 'Change many contacts at once',
    needs: CRM_FULL
  },
  'bulk.delete': {
    group: 'Leads and records',
    label: 'Delete many contacts at once',
    needs: CRM_FULL
  },
  'export.csv': {
    group: 'Leads and records',
    label: 'Export contacts to a CSV file',
    needs: CRM_FULL
  },
  'import.self': { group: 'Leads and records', label: 'Import the business’s own contact list' },
  'import.onboarding': {
    group: 'Leads and records',
    label: 'Import a client’s data during onboarding'
  },
  'calls.read': { group: 'Calls and Alex', label: 'See calls and recordings', needs: ALEX },
  'calls.flag': { group: 'Calls and Alex', label: 'Flag a call for review', needs: ALEX },
  'calls.cost.read': { group: 'Calls and Alex', label: 'See what calls cost', needs: ALEX },
  'alex.settings.client': { group: 'Calls and Alex', label: 'Change Alex settings', needs: ALEX },
  'alex.pause_and_hours': {
    group: 'Calls and Alex',
    label: 'Pause Alex and set call hours',
    needs: ALEX,
    note: 'Today the Alex settings screen lets only the owner change these.'
  },
  'alex.prompt.manage': { group: 'Calls and Alex', label: 'Edit Alex’s script', needs: ALEX },
  'payments.refund': { group: 'Money and approvals', label: 'Refund a payment', needs: INVOICES },
  'invoices.void': { group: 'Money and approvals', label: 'Void an invoice', needs: INVOICES },
  'approvals.decide': {
    group: 'Money and approvals',
    label: 'Approve or reject work that waits for a person'
  },
  'billing.manage': { group: 'Money and approvals', label: 'Manage client billing' },
  'automations.toggle': { group: 'Automations', label: 'Turn automations on or off' },
  'automations.edit': { group: 'Automations', label: 'Propose new automation timing and wording' },
  'automations.approve': { group: 'Automations', label: 'Approve automation changes' },
  'team.manage': {
    group: 'Team and settings',
    label: 'Invite and remove staff and set their permissions'
  },
  'settings.business': {
    group: 'Team and settings',
    label: 'Change business details, branding, pipeline stages, tags and fields'
  },
  'notifications.own': { group: 'Team and settings', label: 'Choose their own notifications' },
  'admin.clients.read': { group: 'Agency', label: 'See clients and their users' },
  'admin.onboard': { group: 'Agency', label: 'Onboard a new client' },
  'viewas.start': { group: 'Agency', label: 'View the portal as a client' },
  'users.client.invite_reset': {
    group: 'Agency',
    label: 'Invite client users and reset their sign in'
  },
  'users.cross_tenant.manage': {
    group: 'Agency',
    label: 'Change roles and deactivate users in any client'
  },
  'admin_accounts.manage': { group: 'Agency', label: 'Manage Kynetic staff accounts' },
  'modules.manage': { group: 'Agency', label: 'Turn a client’s services on or off' },
  'support.manage': { group: 'Agency', label: 'Work client support requests' },
  'audit.read': { group: 'Agency', label: 'Read the audit log' },
  'backups.read': { group: 'Agency', label: 'See backups' },
  'backups.run': { group: 'Agency', label: 'Run a backup' },
  'tenant.delete': { group: 'Agency', label: 'Delete a client' }
};

const TENANT = 'role-table';
const USER = 'role-table';

/** What one role can do with one action, as `can()` decides it. */
export function accessFor(role: RoleKey, action: Action): Access {
  if (role === 'owner' || role === 'staff') {
    const member = (on: boolean): Actor => ({
      userId: USER,
      kyneticRole: null,
      membership: { tenantId: TENANT, role, canExport: on, canBulkDelete: on },
      viewAs: null
    });
    if (can(member(false), action, TENANT)) return 'yes';
    return can(member(true), action, TENANT) ? 'toggle' : 'no';
  }
  const staff = (viewAs: Actor['viewAs']): Actor => ({
    userId: USER,
    kyneticRole: role,
    membership: null,
    viewAs
  });
  if (can(staff(null), action, TENANT)) return 'yes';
  if (can(staff({ tenantId: TENANT, write: false }), action, TENANT)) return 'view_as';
  return can(staff({ tenantId: TENANT, write: true }), action, TENANT) ? 'view_as_write' : 'no';
}

export type RoleRow = {
  action: Action;
  label: string;
  note?: string;
  access: Partial<Record<RoleKey, Access>>;
};
export type RoleGroup = { group: string; rows: RoleRow[] };

/**
 * The table for a set of role columns. A row none of those roles can ever do is left out (so a client
 * never reads agency rows), as is one whose service is off for the client (`has`).
 */
export function roleTable(
  roles: readonly RoleKey[],
  has: (need: ModuleNeed) => boolean = () => true
): RoleGroup[] {
  const rows = (Object.keys(MATRIX) as Action[]).flatMap((action) => {
    const { group, label, needs, note } = WORDING[action];
    if (needs && !has(needs)) return [];
    const access: RoleRow['access'] = {};
    for (const role of roles) access[role] = accessFor(role, action);
    if (roles.every((role) => access[role] === 'no')) return [];
    return [{ group, row: { action, label, note, access } }];
  });
  return GROUPS.map((group) => ({
    group,
    rows: rows.filter((r) => r.group === group).map((r) => r.row)
  })).filter((g) => g.rows.length > 0);
}

/** Actions a Kynetic admin has that stay closed inside a view as session, even with editing on. */
export function closedInViewAs(): string[] {
  const admin = (viewAs: Actor['viewAs']): Actor => ({
    userId: USER,
    kyneticRole: 'admin',
    membership: null,
    viewAs
  });
  return (Object.keys(MATRIX) as Action[])
    .filter(
      (a) =>
        can(admin(null), a, TENANT) && !can(admin({ tenantId: TENANT, write: true }), a, TENANT)
    )
    .map((a) => WORDING[a].label);
}
