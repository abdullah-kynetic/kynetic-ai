// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import { Pager, Person, usePeopleView, ViewSwitch } from '@/components/team/people';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { call } from './call';

type Member = {
  userId: string;
  email: string;
  name: string | null;
  role: 'owner' | 'staff';
  canExport: boolean;
  canBulkDelete: boolean;
};
type Invite = { id: string; email: string; expiresAt: string };

type Row =
  | { key: string; status: 'active'; role: Member['role']; member: Member; invite?: never }
  | { key: string; status: 'invited'; role: 'staff'; invite: Invite; member?: never };

const ROLE = { owner: 'Owner', staff: 'Staff' } as const;

const personOf = (row: Row) =>
  row.member
    ? { name: row.member.name, email: row.member.email }
    : { name: null, email: row.invite.email };

export function TeamManager({
  initial,
  initialView
}: {
  initial: { members: Member[]; invites: Invite[] };
  initialView: PeopleView;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = usePeopleView(initialView);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);

  async function run(p: Promise<{ ok: boolean; message?: string }>) {
    const r = await p;
    setError(r.ok ? null : (r.message ?? 'Something went wrong.'));
    if (r.ok) router.refresh();
  }

  const all: Row[] = [
    ...initial.members.map((m): Row => ({
      key: m.userId,
      status: 'active',
      role: m.role,
      member: m
    })),
    ...initial.invites.map((i): Row => ({ key: i.id, status: 'invited', role: 'staff', invite: i }))
  ];
  const q = search.trim().toLowerCase();
  const matched = all.filter((row) => {
    const { name, email } = personOf(row);
    return (
      (!q || `${name ?? ''} ${email}`.toLowerCase().includes(q)) &&
      (!role || row.role === role) &&
      (!status || row.status === status)
    );
  });
  const shown = pageOf(matched, page);
  const filter = (set: (value: string) => void) => (value: string) => {
    set(value);
    setPage(0);
  };

  const badge = (row: Row) =>
    row.status === 'active' ? (
      <StatusBadge tone='success'>Active</StatusBadge>
    ) : (
      <StatusBadge tone='info'>Invited</StatusBadge>
    );

  const permissions = (row: Row) => {
    const m = row.member;
    if (!m) {
      return (
        <span className='text-muted-foreground text-sm'>
          Invite expires {new Date(row.invite.expiresAt).toLocaleDateString('en-US')}
        </span>
      );
    }
    if (m.role === 'owner') {
      return <span className='text-muted-foreground text-sm'>Everything an owner can do</span>;
    }
    return (
      <div className='flex flex-col'>
        {(
          [
            ['canExport', 'Can export'],
            ['canBulkDelete', 'Can bulk delete']
          ] as const
        ).map(([field, label]) => (
          <label key={field} className='flex min-h-11 items-center gap-2 text-sm'>
            <input
              type='checkbox'
              className='size-4'
              checked={m[field]}
              onChange={(e) =>
                run(call(`/api/settings/team/${m.userId}`, 'PATCH', { [field]: e.target.checked }))
              }
            />
            {label}
            <span className='sr-only'> for {m.email}</span>
          </label>
        ))}
      </div>
    );
  };

  const actions = (row: Row) => {
    if (row.invite) {
      return (
        <Button
          variant='outline'
          size='sm'
          onClick={() => run(call('/api/settings/team/invites', 'DELETE', { id: row.invite.id }))}
        >
          Revoke
        </Button>
      );
    }
    if (row.member.role !== 'staff') return null;
    return (
      <Button
        variant='outline'
        size='sm'
        onClick={() => run(call(`/api/settings/team/${row.member.userId}`, 'DELETE'))}
      >
        Remove
      </Button>
    );
  };

  return (
    <div className='space-y-3'>
      {error && (
        <p role='alert' className='text-destructive text-sm'>
          {error}
        </p>
      )}
      <div className='bg-card rounded-xl border [contain:inline-size]'>
        <div className='flex flex-wrap items-center gap-3 border-b px-4 py-3'>
          <h2 className='sr-only'>Team members</h2>
          <Input
            type='search'
            aria-label='Search team'
            placeholder='Search name or email'
            value={search}
            onChange={(e) => filter(setSearch)(e.target.value)}
            className='w-full sm:w-64'
          />
          <NativeSelect
            aria-label='Filter by role'
            value={role}
            onChange={(e) => filter(setRole)(e.target.value)}
          >
            <NativeSelectOption value=''>All roles</NativeSelectOption>
            <NativeSelectOption value='owner'>Owner</NativeSelectOption>
            <NativeSelectOption value='staff'>Staff</NativeSelectOption>
          </NativeSelect>
          <NativeSelect
            aria-label='Filter by status'
            value={status}
            onChange={(e) => filter(setStatus)(e.target.value)}
          >
            <NativeSelectOption value=''>All statuses</NativeSelectOption>
            <NativeSelectOption value='active'>Active</NativeSelectOption>
            <NativeSelectOption value='invited'>Invited</NativeSelectOption>
          </NativeSelect>
          <ViewSwitch view={view} onChange={setView} />
        </div>

        {matched.length === 0 ? (
          <p className='text-muted-foreground px-4 py-6 text-sm'>No one matches.</p>
        ) : view === 'table' ? (
          <Table scrollLabel='Team members'>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Permissions</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.items.map((row) => (
                <TableRow key={row.key}>
                  <TableCell className='max-w-72 py-2'>
                    <Person {...personOf(row)} />
                  </TableCell>
                  <TableCell>{ROLE[row.role]}</TableCell>
                  <TableCell>{badge(row)}</TableCell>
                  <TableCell className='py-1'>{permissions(row)}</TableCell>
                  <TableCell>{actions(row)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <div className='@container p-4'>
            <ul
              aria-label='Team members'
              className='grid gap-4 @min-[36rem]:grid-cols-2 @min-[56rem]:grid-cols-3'
            >
              {shown.items.map((row) => (
                <li key={row.key} className='flex min-w-0 flex-col gap-3 rounded-xl border p-4'>
                  <Person {...personOf(row)} />
                  <div className='flex flex-wrap items-center gap-2'>
                    <Badge variant='outline'>{ROLE[row.role]}</Badge>
                    {badge(row)}
                  </div>
                  {permissions(row)}
                  <div className='mt-auto empty:hidden'>{actions(row)}</div>
                </li>
              ))}
            </ul>
          </div>
        )}
        <Pager
          total={matched.length}
          noun={['person', 'people']}
          page={shown.page}
          pages={shown.pages}
          onPage={setPage}
        />
      </div>
    </div>
  );
}
