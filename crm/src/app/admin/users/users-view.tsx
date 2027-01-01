// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import { Pager, Person, usePeopleView, ViewSwitch } from '@/components/team/people';
import { Badge, StatusBadge, type StatusTone } from '@/components/ui/badge';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { pageOf, type PeopleView } from '@/lib/people-view';
import * as React from 'react';
import { UserActions } from './user-actions';

export type UserCard = {
  userId: string | null;
  invitationId: string | null;
  email: string;
  name: string | null;
  kyneticRole: 'admin' | 'va' | null;
  status: 'active' | 'disabled' | 'invited';
  tenantId: string | null;
  tenantName: string | null;
  membershipRole: 'owner' | 'staff' | null;
  /** Last sign-in, or when the invite runs out. Formatted on the server. */
  detail: string;
};

const TONE: Record<UserCard['status'], StatusTone> = {
  active: 'success',
  disabled: 'error',
  invited: 'info'
};
const STATUS: Record<UserCard['status'], string> = {
  active: 'Active',
  disabled: 'Deactivated',
  invited: 'Invited'
};
const ROLES = { admin: 'Kynetic admin', va: 'Kynetic VA', owner: 'Owner', staff: 'Staff' } as const;

const roleOf = (r: UserCard): keyof typeof ROLES =>
  r.kyneticRole ?? (r.membershipRole === 'owner' ? 'owner' : 'staff');

export function UsersView({
  rows,
  viewer,
  initialView,
  truncated
}: {
  rows: UserCard[];
  viewer: { id: string; role: 'admin' | 'va' };
  initialView: PeopleView;
  truncated: boolean;
}) {
  const [view, setView] = usePeopleView(initialView);
  const [role, setRole] = React.useState('');
  const [status, setStatus] = React.useState('');
  const [page, setPage] = React.useState(0);

  const matched = rows.filter(
    (r) => (!role || roleOf(r) === role) && (!status || r.status === status)
  );
  const shown = pageOf(matched, page);
  const keyOf = (r: UserCard) => `${r.userId ?? r.invitationId}:${r.tenantId ?? 'none'}`;

  const badge = (r: UserCard) => (
    <StatusBadge tone={TONE[r.status]}>{STATUS[r.status]}</StatusBadge>
  );
  const actions = (r: UserCard) =>
    r.userId && r.status !== 'invited' ? (
      <UserActions
        viewerRole={viewer.role}
        row={{
          userId: r.userId,
          email: r.email,
          status: r.status,
          kyneticRole: r.kyneticRole,
          tenantId: r.tenantId,
          membershipRole: r.membershipRole,
          isSelf: r.userId === viewer.id
        }}
      />
    ) : null;

  return (
    <div className='bg-card rounded-xl border [contain:inline-size]'>
      <div className='flex flex-wrap items-center gap-3 border-b px-4 py-3'>
        <h2 className='sr-only'>All users</h2>
        <NativeSelect
          aria-label='Filter by role'
          value={role}
          onChange={(e) => {
            setRole(e.target.value);
            setPage(0);
          }}
        >
          <NativeSelectOption value=''>All roles</NativeSelectOption>
          {Object.entries(ROLES).map(([value, label]) => (
            <NativeSelectOption key={value} value={value}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label='Filter by status'
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(0);
          }}
        >
          <NativeSelectOption value=''>All statuses</NativeSelectOption>
          {Object.entries(STATUS).map(([value, label]) => (
            <NativeSelectOption key={value} value={value}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <ViewSwitch view={view} onChange={setView} />
      </div>

      {truncated ? (
        <p className='text-muted-foreground border-b px-4 py-2 text-sm'>
          Only the first {rows.length} are listed. Search or pick a client to narrow the list.
        </p>
      ) : null}

      {matched.length === 0 ? (
        <p className='text-muted-foreground px-4 py-6 text-sm'>No users match.</p>
      ) : view === 'table' ? (
        <Table scrollLabel='Users'>
          <TableHeader>
            <TableRow>
              <TableHead>Person</TableHead>
              <TableHead>Client</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Last sign-in</TableHead>
              <TableHead>Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.items.map((r) => (
              <TableRow key={keyOf(r)}>
                <TableCell className='max-w-72 py-2'>
                  <Person name={r.name} email={r.email} />
                </TableCell>
                <TableCell className='max-w-40 min-w-36 wrap-anywhere whitespace-normal'>
                  {r.tenantName ?? 'Kynetic'}
                </TableCell>
                <TableCell>{ROLES[roleOf(r)]}</TableCell>
                <TableCell>{badge(r)}</TableCell>
                <TableCell>{r.detail}</TableCell>
                <TableCell className='min-w-64 py-1'>{actions(r)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <div className='@container p-4'>
          <ul
            aria-label='Users'
            className='grid gap-4 @min-[36rem]:grid-cols-2 @min-[56rem]:grid-cols-3'
          >
            {shown.items.map((r) => (
              <li key={keyOf(r)} className='flex min-w-0 flex-col gap-3 rounded-xl border p-4'>
                <Person name={r.name} email={r.email} />
                <div className='flex flex-wrap items-center gap-2'>
                  <Badge variant='outline'>{ROLES[roleOf(r)]}</Badge>
                  {badge(r)}
                </div>
                <dl className='grid gap-2 text-sm wrap-anywhere'>
                  <div>
                    <dt className='text-muted-foreground text-xs'>Client</dt>
                    <dd>{r.tenantName ?? 'Kynetic'}</dd>
                  </div>
                  <div>
                    <dt className='text-muted-foreground text-xs'>
                      {r.status === 'invited' ? 'Invite' : 'Last sign-in'}
                    </dt>
                    <dd className='tabular-nums'>{r.detail}</dd>
                  </div>
                </dl>
                <div className='mt-auto empty:hidden'>{actions(r)}</div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Pager
        total={matched.length}
        noun={['user', 'users']}
        page={shown.page}
        pages={shown.pages}
        onPage={setPage}
      />
    </div>
  );
}
