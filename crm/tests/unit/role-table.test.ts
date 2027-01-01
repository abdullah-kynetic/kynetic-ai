import { describe, expect, it } from 'vitest';
import { accessFor, closedInViewAs, roleTable, type RoleKey } from '@/lib/role-table';
import { MATRIX, type Action } from '@/server/auth/permissions';

const ROLES: RoleKey[] = ['admin', 'va', 'owner', 'staff'];
const actions = Object.keys(MATRIX) as Action[];
const rows = (groups: ReturnType<typeof roleTable>) => groups.flatMap((g) => g.rows);

describe('Part 7 roles table', () => {
  it('has one worded row for every action in the permission map', () => {
    const all = rows(roleTable(ROLES));
    expect(all.map((r) => r.action).toSorted()).toEqual(actions.toSorted());
    expect(new Set(all.map((r) => r.label)).size).toBe(actions.length);
  });

  it('says in every cell what the permission map says', () => {
    for (const { action, access } of rows(roleTable(ROLES))) {
      const row: Record<string, boolean | string> = MATRIX[action];
      for (const role of ROLES) {
        const cell = row[role];
        const want =
          cell === 'viewAs' ? (row.write ? 'view_as_write' : 'view_as') : cell ? 'yes' : 'no';
        expect(access[role], `${action} ${role}`).toBe(cell === 'toggle' ? 'toggle' : want);
      }
    }
  });

  it('follows a change to the map, so nothing is typed by hand', () => {
    const cell = MATRIX['team.manage'] as { staff: boolean };
    expect(accessFor('staff', 'team.manage')).toBe('no');
    cell.staff = true;
    try {
      const row = rows(roleTable(['staff'])).find((r) => r.action === 'team.manage');
      expect(row?.access.staff).toBe('yes');
    } finally {
      cell.staff = false;
    }
  });

  it('shows a client no agency rows', () => {
    const client = roleTable(['owner', 'staff']);
    expect(client.map((g) => g.group)).not.toContain('Agency');
    for (const { action } of rows(client))
      expect(MATRIX[action].owner || MATRIX[action].staff, action).toBeTruthy();
  });

  it('leaves out the rows of a service the client does not have', () => {
    const listed = rows(roleTable(['owner', 'staff'], () => false)).map((r) => r.action);
    expect(listed).toContain('team.manage');
    for (const off of ['calls.read', 'export.csv', 'invoices.void'])
      expect(listed).not.toContain(off);
  });

  it('names what stays closed during view as', () => {
    expect(closedInViewAs()).toContain('Export contacts to a CSV file');
    expect(closedInViewAs()).not.toContain('See calls and recordings');
  });
});
