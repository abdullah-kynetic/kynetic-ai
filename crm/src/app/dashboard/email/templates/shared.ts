import { getEnv } from '@/server/env';
import { loadShellContext } from '@/server/shell';
import { cookies, headers } from 'next/headers';

// SPEC-6-05 section 10: what every template screen needs before it draws anything. Owners (and
// Kynetic admins acting for them) edit templates; staff and VAs can look but not change them.

export type TemplatePageContext =
  | { kind: 'signed_out' }
  | { kind: 'no_client' }
  | {
      kind: 'ok';
      ctx: { tenantId: string; userId: string; role: 'owner' | 'admin' | 'staff' | 'va' };
      canEdit: boolean;
      email: string;
      sendingOn: boolean;
    };

export async function templatePageContext(): Promise<TemplatePageContext> {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  if (!shell) return { kind: 'signed_out' };
  if (!shell.tenant) return { kind: 'no_client' };
  return {
    kind: 'ok',
    ctx: { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role },
    canEdit: shell.role === 'owner' || shell.role === 'admin',
    email: shell.user.email,
    // Marketing email has one switch until Q-13 names its own (decision 2026-12-17, T6-B).
    sendingOn: getEnv().EMAIL_BROADCASTS_ENABLED
  };
}

export const updatedLabel = (iso: string) =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(new Date(iso));
