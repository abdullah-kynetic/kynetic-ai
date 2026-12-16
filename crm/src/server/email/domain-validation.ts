// SPEC-6-01: sending-domain input rules. Pure.
const FREE_MAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'ymail.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'zoho.com'
]);
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export type DomainCheck = { ok: true; domain: string } | { ok: false; reason: string };

/** Lower-cases and validates a fully qualified domain. Refuses free-mail domains, IPs and typos. */
export function validateSendingDomain(input: string): DomainCheck {
  const domain = input.trim().toLowerCase().replace(/\.$/, '');
  if (!domain || domain.length > 253)
    return { ok: false, reason: 'Enter a domain such as mail.yourbusiness.com.' };
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(domain) || domain.includes(':'))
    return { ok: false, reason: 'Use a domain name, not an IP address.' };
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l)))
    return { ok: false, reason: 'That is not a valid domain name.' };
  const root = labels.slice(-2).join('.');
  if (FREE_MAIL.has(root) || FREE_MAIL.has(domain))
    return { ok: false, reason: 'Use your own business domain, not a free email service.' };
  return { ok: true, domain };
}

/** SPEC-6-01-A7: a marketing sender needs a physical address (CAN-SPAM footer). */
export function validateSender(i: {
  stream: 'system' | 'marketing';
  localPart: string;
  businessAddress?: string | null;
}): { ok: true } | { ok: false; reason: string } {
  if (!/^[a-z0-9._-]{1,64}$/.test(i.localPart))
    return {
      ok: false,
      reason: 'The address before the @ may use letters, numbers, dot, dash and underscore.'
    };
  if (i.stream === 'marketing' && !i.businessAddress?.trim())
    return { ok: false, reason: 'Marketing email needs your business mailing address.' };
  return { ok: true };
}
