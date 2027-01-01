import { HydrationBoundary } from '@/components/perf/hydration-boundary';
import { navGroups } from '@/config/nav-config';
import { clientNavFor } from '@/config/shop-nav';
import { StaticWorkspaceCard } from '@/components/workspace/workspace-card';
import KBar from '@/components/kbar';
import AppSidebar from '@/components/layout/app-sidebar';
import Header from '@/components/layout/header';
import { LayoutPreferencesProvider } from '@/components/layout/layout-preferences-provider';
import { SIDEBAR_SIZE } from '@/components/layout/sidebar-size';
import { layoutPreferences } from '@/lib/layout-preferences';
import { ModulesProvider } from '@/components/modules/module-gate';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { ViewAsProvider } from '@/components/view-as/view-as-context';
import { ViewAsBanner, VIEW_AS_BANNER_HEIGHT } from '@/components/view-as/view-as-banner';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { loadShellContext, roleLabel } from '@/server/shell';
import { isAllowedDuringBuild, loadClientBuildState } from '@/server/admin/build-systems';
import { buildNavGroups } from '@/config/build-nav';
import { getEnv } from '@/server/env';
import { pendingDocuments } from '@/server/terms';
import { termsRedirectTarget } from '@/server/terms/gate';
import { brandingCss } from '@/lib/branding/color';
import { NoClientSelected } from './no-client-selected';
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { CSSProperties } from 'react';

async function termsGateTarget(userId: string, role: string, requestHeaders: Headers) {
  const enabled = getEnv().TERMS_GATE_ENABLED;
  const staff = role === 'admin' || role === 'va';
  if (!enabled || staff) return null;
  const pending = (await pendingDocuments(userId)).length > 0;
  return termsRedirectTarget({
    enabled,
    staff,
    pending,
    path: requestPath(requestHeaders)
  });
}

function requestPath(requestHeaders: Headers): string {
  for (const name of ['x-pathname', 'next-url', 'x-invoke-path', 'x-matched-path']) {
    const value = requestHeaders.get(name);
    if (value && value.startsWith('/') && !value.startsWith('//')) return value;
  }
  const referer = requestHeaders.get('referer');
  if (!referer) return '/dashboard';
  try {
    const url = new URL(referer);
    return `${url.pathname}${url.search}`;
  } catch {
    return '/dashboard';
  }
}

export const metadata: Metadata = {
  title: 'Dashboard',
  robots: {
    index: false,
    follow: false
  }
};

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(
    requestHeaders,
    cookieStore.get('tenant_id')?.value,
    undefined,
    cookieStore.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell) redirect('/sign-in');
  // A view-as cookie with no live session behind it (the 30 minutes ran out, or it is stale): close it
  // out, clear the cookies and send the admin back to the page they started from.
  if (cookieStore.get(VIEW_AS_COOKIE)?.value && !shell.viewAs) redirect('/view-as/expired');

  const termsTarget = await termsGateTarget(shell.user.id, shell.role, requestHeaders);
  if (termsTarget) redirect(termsTarget);

  // Only Kynetic staff are shown the way into the admin side; the admin routes check the role again.
  // Inside a view-as session the page is the client's, so there is no way into the admin side.
  // A client that is not live yet and has systems listed sees the build portal only (Building, Testing).
  const buildState = shell.tenant
    ? await loadClientBuildState({
        tenantId: shell.tenant.id,
        userId: shell.user.id,
        role: shell.role
      })
    : null;
  if (buildState && !isAllowedDuringBuild(requestPath(requestHeaders)))
    redirect('/dashboard/build');
  const groups = buildState ? buildNavGroups : clientNavFor(shell.modules, navGroups);
  // Under view-as the page is the client's: no way into the admin side and no layout controls.
  const staff = (shell.role === 'admin' || shell.role === 'va') && !shell.viewAs;
  const layout = layoutPreferences((name) => cookieStore.get(name)?.value, staff);
  const account = {
    user: { ...shell.user, roleLabel: roleLabel(shell.role) },
    settingsHref: '/dashboard/settings',
    helpHref: '/dashboard/help',
    adminHref: staff ? '/admin' : undefined
  };
  const viewAs = shell.viewAs;
  return (
    <ModulesProvider modules={shell.modules}>
      {/* F-39: tenant color, server-rendered so there is no flash. Admin sessions keep Kynetic orange. */}
      {shell.tenant?.primaryColor && shell.role !== 'admin' && shell.role !== 'va' && (
        <style>{brandingCss(shell.tenant.primaryColor)}</style>
      )}
      <ViewAsProvider
        value={viewAs ? { tenantName: viewAs.tenantName, readOnly: viewAs.readOnly } : null}
      >
        <div
          style={viewAs ? ({ '--view-as-h': VIEW_AS_BANNER_HEIGHT } as CSSProperties) : undefined}
        >
          {viewAs && (
            <ViewAsBanner
              tenantName={viewAs.tenantName}
              adminName={shell.user.name ?? shell.user.email}
              msRemaining={viewAs.msRemaining}
            />
          )}
          <KBar groups={groups} role={shell.role}>
            <SidebarProvider defaultOpen={layout.sidebarOpen} locked={!staff} style={SIDEBAR_SIZE}>
              <a
                href='#main-content'
                className='bg-background ring-ring sr-only rounded-md px-3 py-2 text-sm font-medium shadow focus:not-sr-only focus:absolute focus:top-2 focus:start-2 focus:z-50 focus:ring-2'
              >
                Skip to content
              </a>
              <AppSidebar
                groups={groups}
                role={shell.role}
                workspace={
                  <StaticWorkspaceCard
                    name={shell.tenant?.name ?? 'Kynetic AI'}
                    detail={shell.tenant ? 'Client portal' : 'Agency admin'}
                    logoUrl={shell.tenant?.logoUrl}
                  />
                }
                account={account}
                collapsible={staff}
              />
              <SidebarInset id='main-content' tabIndex={-1} className='scroll-mt-16'>
                <LayoutPreferencesProvider initialContentWidth={layout.contentWidth}>
                  <HydrationBoundary>
                    <Header account={account} layoutControls={staff} />
                  </HydrationBoundary>
                  {shell.tenant ? children : <NoClientSelected />}
                </LayoutPreferencesProvider>
              </SidebarInset>
            </SidebarProvider>
          </KBar>
        </div>
      </ViewAsProvider>
    </ModulesProvider>
  );
}
