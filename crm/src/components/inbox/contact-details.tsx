// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import Link from 'next/link';
import { Initials } from '@/components/inbox/initials';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ContactDetail, ConsentStatus } from '@/server/contacts/detail';

const CHANNEL: Record<ConsentStatus['channel'], string> = {
  phone_call: 'Phone calls',
  sms: 'Text messages',
  email: 'Email'
};
const STATE: Record<ConsentStatus['state'], string> = {
  none: 'No consent recorded',
  consented: 'Consent on file',
  revoked: 'Consent revoked',
  opted_out: 'Opted out',
  dnc: 'Do not contact'
};
const STOPPED: ConsentStatus['state'][] = ['revoked', 'opted_out', 'dnc'];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className='flex flex-col'>
      <dt className='text-muted-foreground text-xs'>{label}</dt>
      <dd className='text-sm break-words'>{children}</dd>
    </div>
  );
}

/** Who is on the other end of the conversation: how to reach them and what they agreed to. */
export function ContactDetails({ detail }: { detail: ContactDetail }) {
  const { contact, company, owner, consent } = detail;
  const name = [contact.firstName, contact.lastName].filter(Boolean).join(' ') || 'Unnamed contact';
  return (
    <div className='flex flex-col gap-4 p-4'>
      <div className='flex items-center gap-3'>
        <Initials name={name} className='size-10 text-sm' />
        <p className='min-w-0 font-medium break-words'>{name}</p>
      </div>
      <Link
        href={`/dashboard/leads/contacts/${contact.id}`}
        className={cn(buttonVariants({ variant: 'outline' }))}
      >
        Open contact
      </Link>
      <dl className='flex flex-col gap-3'>
        <Row label='Phone'>{contact.primaryPhoneE164 ?? 'None on file'}</Row>
        <Row label='Email'>{contact.primaryEmail ?? 'None on file'}</Row>
        {company && <Row label='Company'>{company.name}</Row>}
        {owner && <Row label='Owner'>{owner.name ?? owner.email}</Row>}
        {consent.map((c) => (
          <Row key={c.channel} label={CHANNEL[c.channel]}>
            <span className={STOPPED.includes(c.state) ? 'text-destructive font-medium' : ''}>
              {STATE[c.state]}
            </span>
          </Row>
        ))}
      </dl>
    </div>
  );
}
