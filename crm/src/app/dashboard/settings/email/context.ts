import { getEnv } from '@/server/env';
import { isModuleEnabled } from '@/server/modules';
import { loadShellContext } from '@/server/shell';
import { cookies, headers } from 'next/headers';

// SPEC-6-01 section 10: who may see and change Settings > Email sending. Owners, and Kynetic admins
// acting for them, change domains; staff and VAs see a polite stop.

export type EmailSettingsContext =
  | { kind: 'signed_out' }
  | { kind: 'no_client' }
  | { kind: 'no_permission' }
  | {
      kind: 'ok';
      ctx: { tenantId: string; userId: string; role: 'owner' | 'admin' };
      marketingOn: boolean;
      flagOn: boolean;
    };

export async function emailSettingsContext(): Promise<EmailSettingsContext> {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  if (!shell) return { kind: 'signed_out' };
  if (!shell.tenant) return { kind: 'no_client' };
  if (shell.role !== 'owner' && shell.role !== 'admin') return { kind: 'no_permission' };
  const ctx = { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role };
  return {
    kind: 'ok',
    ctx,
    marketingOn: await isModuleEnabled(ctx, 'email_marketing'),
    flagOn: getEnv().EMAIL_DOMAINS_ENABLED
  };
}
