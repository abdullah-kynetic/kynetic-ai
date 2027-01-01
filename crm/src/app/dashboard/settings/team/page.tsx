import { SettingsPage } from '../settings-page';
import { PeopleTabs } from '@/components/team/people-tabs';
import { RoleTable } from '@/components/team/role-table';
import { PEOPLE_VIEW_COOKIE, peopleView } from '@/lib/people-view';
import { roleTable } from '@/lib/role-table';
import { can } from '@/server/auth/permissions';
import { loadEnabledModules } from '@/server/modules';
import { moduleSatisfied } from '@/server/modules/keys';
import { listTeam, settingsScope } from '@/server/settings';
import { cookies, headers } from 'next/headers';
import { InviteStaff } from './invite-staff';
import { TeamManager } from './team-manager';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Team' };

const COLUMNS = ['owner', 'staff'] as const;

export default async function TeamSettingsPage() {
  const requestHeaders = await headers();
  const { ctx, actor } = await settingsScope(requestHeaders);
  // Staff cannot open team settings (F-41).
  if (!can(actor, 'team.manage', ctx.tenantId)) {
    return (
      <SettingsPage pageTitle='Team' access={false}>
        {null}
      </SettingsPage>
    );
  }
  const [team, modules, cookieStore] = await Promise.all([
    listTeam(ctx, actor),
    loadEnabledModules(ctx),
    cookies()
  ]);
  const view = peopleView(
    cookieStore.get(PEOPLE_VIEW_COOKIE)?.value,
    requestHeaders.get('user-agent')
  );
  return (
    <SettingsPage
      pageTitle='Team'
      pageDescription='Invite staff and choose what they can do'
      pageAction={<InviteStaff />}
    >
      <PeopleTabs
        label='Members'
        people={<TeamManager initial={team} initialView={view} />}
        roles={
          <RoleTable
            roles={COLUMNS}
            groups={roleTable(COLUMNS, (need) => moduleSatisfied(modules, need))}
          />
        }
      />
    </SettingsPage>
  );
}
