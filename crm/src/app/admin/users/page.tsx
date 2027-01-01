import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { PeopleTabs } from '@/components/team/people-tabs';
import { RoleTable } from '@/components/team/role-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { PEOPLE_VIEW_COOKIE, peopleView } from '@/lib/people-view';
import { closedInViewAs, roleTable } from '@/lib/role-table';
import { listTenantOptions, listUsers } from '@/server/admin';
import { requireUser } from '@/server/auth';
import { cookies, headers } from 'next/headers';
import { forbidden } from 'next/navigation';
import { z } from 'zod';
import { InviteUser } from './invite-user';
import { UsersView } from './users-view';

export const metadata = { title: 'Users' };
export const dynamic = 'force-dynamic';

const COLUMNS = ['admin', 'va', 'owner', 'staff'] as const;
/** What `listUsers` returns when no limit is asked for. */
const SERVER_LIMIT = 200;

/** Users across tenants (F-61, M8a-03). Admin: everything. VA: list, invite and reset client users. */
export default async function AdminUsersPage({
  searchParams
}: {
  searchParams: Promise<{ q?: string; tenant?: string }>;
}) {
  const requestHeaders = await headers();
  const user = await requireUser(requestHeaders);
  if (!user.kyneticRole) forbidden();
  const who = { id: user.id, kyneticRole: user.kyneticRole };
  const { q, tenant } = await searchParams;
  const tenantId = z.uuid().safeParse(tenant).data;
  const [rows, tenants, cookieStore] = await Promise.all([
    listUsers(who, { search: q?.slice(0, 200), tenantId }),
    listTenantOptions(who),
    cookies()
  ]);
  const view = peopleView(
    cookieStore.get(PEOPLE_VIEW_COOKIE)?.value,
    requestHeaders.get('user-agent')
  );
  const people = rows.map((r) => ({
    ...r,
    detail:
      r.status === 'invited'
        ? `Expires ${r.inviteExpiresAt?.toLocaleDateString('en-US') ?? ''}`
        : (r.lastLoginAt?.toLocaleDateString('en-US') ?? 'Never')
  }));

  return (
    <PageContainer
      pageTitle='Users'
      pageDescription='Everyone with access, across all clients. Invite, reset or deactivate from here.'
      pageHeaderAction={<InviteUser tenants={tenants} />}
    >
      <PeopleTabs
        label='Users'
        people={
          <div className='space-y-4'>
            <form method='get' className='flex flex-wrap items-end gap-3' role='search'>
              <Input
                name='q'
                defaultValue={q}
                placeholder='Search name or email'
                aria-label='Search users'
                className='w-64'
              />
              <NativeSelect
                name='tenant'
                defaultValue={tenantId ?? ''}
                aria-label='Filter by client'
              >
                <NativeSelectOption value=''>All clients</NativeSelectOption>
                {tenants.map((t) => (
                  <NativeSelectOption key={t.id} value={t.id}>
                    {t.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <Button type='submit' variant='outline'>
                Filter
              </Button>
            </form>
            <UsersView
              rows={people}
              viewer={{ id: user.id, role: user.kyneticRole! }}
              initialView={view}
              truncated={rows.length >= SERVER_LIMIT}
            />
          </div>
        }
        roles={
          <RoleTable
            roles={COLUMNS}
            groups={roleTable(COLUMNS)}
            footnote={`Closed during view as, even with editing on: ${closedInViewAs().join('; ')}.`}
          />
        }
      />
    </PageContainer>
  );
}
