'use server';

import { getEmailProvider } from '@/server/adapters/email';
import {
  createSendingDomain,
  EmailDomainError,
  refreshSendingDomain,
  saveSender
} from '@/server/email';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { emailSettingsContext } from './context';

// SPEC-6-01 section 10. Plain form posts that do one thing and come back to the page with a notice.
// The provider is the one wired at boot (the fake under PROVIDER_MODE=stub); the server functions
// refuse everything while EMAIL_DOMAINS_ENABLED is off. Nothing here sends email.

const PAGE = '/dashboard/settings/email';
const PROVIDER_DOWN = 'Could not reach the email service. Your settings are safe. Try again.';

const back = (q: Record<string, string>) => `${PAGE}?${new URLSearchParams(q).toString()}`;

function messageOf(err: unknown): string {
  if (err instanceof EmailDomainError) {
    if (err.code === 'PROVIDER_UNAVAILABLE') return PROVIDER_DOWN;
    if (err.code === 'MODULE_OFF')
      return 'Email marketing is not on for your account. Ask Kynetic to turn it on.';
    return err.message;
  }
  return 'That did not work. Try again.';
}

async function scope() {
  const page = await emailSettingsContext();
  if (page.kind !== 'ok') redirect(PAGE);
  return page;
}

const field = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

export async function addDomainAction(form: FormData): Promise<void> {
  const page = await scope();
  let target = back({ saved: 'Domain added. Add the records below where you manage your domain.' });
  try {
    if (!page.marketingOn) throw new EmailDomainError('MODULE_OFF', 'off');
    await createSendingDomain(
      page.ctx,
      { stream: 'marketing', domain: field(form, 'domain') },
      { provider: getEmailProvider() }
    );
  } catch (err) {
    target = back({ error: messageOf(err) });
  }
  revalidatePath(PAGE);
  redirect(target);
}

export async function checkDomainAction(form: FormData): Promise<void> {
  const page = await scope();
  let target = back({ saved: 'Checked with the email service.' });
  try {
    const row = await refreshSendingDomain(page.ctx, field(form, 'id'), {
      provider: getEmailProvider()
    });
    if (row.lastError) target = back({ error: PROVIDER_DOWN });
  } catch (err) {
    target = back({ error: messageOf(err) });
  }
  revalidatePath(PAGE);
  redirect(target);
}

export async function saveSenderAction(form: FormData): Promise<void> {
  const page = await scope();
  let target = back({ saved: 'Sender saved.' });
  try {
    const stream = field(form, 'stream') === 'system' ? 'system' : 'marketing';
    if (stream === 'marketing' && !page.marketingOn)
      throw new EmailDomainError('MODULE_OFF', 'off');
    await saveSender(page.ctx, {
      stream,
      fromName: field(form, 'fromName'),
      localPart: field(form, 'localPart'),
      replyTo: field(form, 'replyTo') || undefined,
      businessAddress: field(form, 'businessAddress') || undefined
    });
  } catch (err) {
    target = back({ error: messageOf(err) });
  }
  revalidatePath(PAGE);
  redirect(target);
}
