// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import { Icons } from '@/components/icons';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { ACCESS_LABEL, ROLE_LABEL, type RoleGroup, type RoleKey } from '@/lib/role-table';
import { Fragment } from 'react';

/** Read only. Nothing here changes a permission. */
export function RoleTable({
  roles,
  groups,
  footnote
}: {
  roles: readonly RoleKey[];
  groups: RoleGroup[];
  footnote?: string;
}) {
  return (
    <div className='bg-card rounded-xl border [contain:inline-size]'>
      <div className='border-b px-4 py-3'>
        <h2 className='text-base font-medium'>What each role can do</h2>
        <p className='text-muted-foreground text-sm'>
          This table is read only. Change a person’s role or permissions in the list of people.
        </p>
      </div>
      <Table scrollLabel='What each role can do'>
        <TableHeader>
          <TableRow>
            <TableHead>Can they…</TableHead>
            {roles.map((role) => (
              <TableHead key={role} className='whitespace-normal'>
                {ROLE_LABEL[role]}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.map(({ group, rows }) => (
            <Fragment key={group}>
              <TableRow>
                <TableHead scope='colgroup' colSpan={roles.length + 1} className='bg-muted'>
                  {group}
                </TableHead>
              </TableRow>
              {rows.map((row) => (
                <TableRow key={row.action} data-action={row.action}>
                  <th
                    scope='row'
                    className={`${roles.length > 2 ? 'min-w-52' : 'min-w-36'} px-3 py-2 text-left align-middle font-normal whitespace-normal`}
                  >
                    {row.label}
                    {row.note ? (
                      <span className='text-muted-foreground block text-xs'>{row.note}</span>
                    ) : null}
                  </th>
                  {roles.map((role) => {
                    const access = row.access[role]!;
                    return (
                      <TableCell
                        key={role}
                        className={`${roles.length > 2 ? 'min-w-28' : ''} py-2 whitespace-normal`}
                      >
                        <span
                          className={
                            access === 'no'
                              ? 'text-muted-foreground flex items-center gap-1.5'
                              : 'flex items-center gap-1.5'
                          }
                        >
                          {access === 'yes' ? (
                            <Icons.check aria-hidden='true' className='text-success size-4' />
                          ) : null}
                          {ACCESS_LABEL[access]}
                        </span>
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </Fragment>
          ))}
        </TableBody>
      </Table>
      {footnote ? (
        <p className='text-muted-foreground border-t px-4 py-3 text-sm'>{footnote}</p>
      ) : null}
    </div>
  );
}
