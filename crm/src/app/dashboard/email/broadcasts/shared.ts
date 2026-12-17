import { getEnv } from '@/server/env';
import { loadShellContext } from '@/server/shell';
import type { BroadcastStatus } from '@/server/email';
import { cookies, headers } from 'next/headers';

// SPEC-6-02 section 10: what every broadcast screen needs to know before it draws anything.

export type BroadcastPageContext =
  | { kind: 'signed_out' }
  | { kind: 'no_client' }
  | { kind: 'no_permission' }
  | {
      kind: 'ok';
      ctx: { tenantId: string; userId: string; role: 'owner' | 'admin' };
      email: string;
      sendingOn: boolean;
    };

/** Owners (and Kynetic admins acting for them) send broadcasts; staff and VAs see a polite stop. */
export async function broadcastPageContext(): Promise<BroadcastPageContext> {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  if (!shell) return { kind: 'signed_out' };
  if (!shell.tenant) return { kind: 'no_client' };
  if (shell.role !== 'owner' && shell.role !== 'admin') return { kind: 'no_permission' };
  return {
    kind: 'ok',
    ctx: { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role },
    email: shell.user.email,
    sendingOn: getEnv().EMAIL_BROADCASTS_ENABLED
  };
}

export const STATUS_LABEL: Record<BroadcastStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  sending: 'Sending',
  paused: 'Paused',
  sent: 'Sent',
  cancelled: 'Cancelled',
  failed: 'Failed'
};

export const STATUS_TONE: Record<
  BroadcastStatus,
  'neutral' | 'info' | 'warning' | 'success' | 'error'
> = {
  draft: 'neutral',
  scheduled: 'info',
  sending: 'info',
  paused: 'warning',
  sent: 'success',
  cancelled: 'neutral',
  failed: 'error'
};

/** The Review step's blockers, in words an owner can act on. */
export const BLOCKER_TEXT: Record<string, string> = {
  domain_not_verified: 'Your sending domain is not verified yet.',
  no_business_address:
    'Add your business mailing address to the sender. The law needs it in every email.',
  unsubscribe_not_configured:
    'Unsubscribe links are not set up yet. Ask Kynetic to finish email setup.',
  no_test_email: 'Send yourself a test email first.',
  empty_body: 'The email has no content yet.',
  unknown_merge_field:
    'The email uses a merge field we do not know. Use first_name or business_name.',
  no_recipients: 'No one in this audience can receive it.'
};

export const SKIP_REASON_TEXT: Record<string, string> = {
  suppressed: 'unsubscribed, bounced or complained',
  no_consent: 'no email consent',
  noConsent: 'no email consent',
  dnc: 'asked not to be contacted',
  quiet_hours: 'quiet hours',
  invalid_address: 'address not valid'
};

export const dateTimeLabel = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'UTC',
        timeZoneName: 'short'
      }).format(new Date(iso))
    : '';

export const n = (v: number) => v.toLocaleString('en-US');
