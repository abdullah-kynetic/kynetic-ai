import { notFound } from 'next/navigation';
import {
  DomainsLoading,
  DomainsNoPermission,
  DomainsSection,
  HealthCard,
  type DomainRow,
  type DomainsView
} from '@/components/email/sending-settings';
import { componentGalleryOpen } from '../components/access';

// Test-only page for SPEC-6-01-A8 and SPEC-6-06-A8: every state of the email domains section and
// the email health card, drawn from fixed props so the axe scan sees each one. 404 unless
// COMPONENT_GALLERY=1, like /dev/components.
export const dynamic = 'force-dynamic';

const records = (ok: boolean) => [
  {
    type: 'MX',
    name: 'send.mail.example.test',
    value: 'feedback-smtp.us-east-1.amazonses.com',
    status: ok ? 'verified' : 'pending'
  },
  {
    type: 'TXT',
    name: 'send.mail.example.test',
    value: 'v=spf1 include:amazonses.com ~all',
    status: 'verified'
  },
  {
    type: 'TXT',
    name: 'resend._domainkey.mail.example.test',
    value: 'p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC1example',
    status: ok ? 'verified' : 'failed'
  }
];

const row = (over: Partial<DomainRow> & Pick<DomainRow, 'id' | 'status'>): DomainRow => ({
  stream: 'marketing',
  domain: 'mail.example.test',
  records: records(over.status === 'verified'),
  verifiedAt: null,
  sender: null,
  ...over
});

const systemRow = row({
  id: 'sys',
  stream: 'system',
  domain: 'notify.example.test',
  status: 'verified',
  verifiedAt: '2026-11-02T00:00:00Z',
  sender: { fromName: 'Acme Remodeling', localPart: 'hello', replyTo: null, businessAddress: null }
});

const base: DomainsView = {
  rows: [],
  canEdit: true,
  marketingOn: true,
  flagOn: true,
  isStaff: false
};

const noop = async () => {
  'use server';
};

const STATES: { name: string; view: DomainsView }[] = [
  { name: 'Empty', view: base },
  { name: 'Pending', view: { ...base, rows: [row({ id: 'p', status: 'pending' })] } },
  {
    name: 'Verified',
    view: {
      ...base,
      rows: [
        row({
          id: 'v',
          status: 'verified',
          verifiedAt: '2026-12-01T00:00:00Z',
          sender: {
            fromName: 'Acme Remodeling',
            localPart: 'news',
            replyTo: 'office@example.test',
            businessAddress: '1 Test St, Austin, TX 78701'
          }
        })
      ]
    }
  },
  { name: 'Failed', view: { ...base, rows: [row({ id: 'f', status: 'failed' })] } },
  {
    name: 'Error',
    view: {
      ...base,
      error: 'Could not reach the email service. Your settings are safe. Try again.'
    }
  },
  {
    name: 'Module off',
    view: { ...base, marketingOn: false, rows: [systemRow, row({ id: 'm', status: 'pending' })] }
  },
  { name: 'Flag off', view: { ...base, flagOn: false, isStaff: true, rows: [systemRow] } }
];

export default function Page() {
  if (!componentGalleryOpen(process.env.NODE_ENV ?? 'production', process.env.COMPONENT_GALLERY))
    notFound();
  return (
    <main className='mx-auto flex w-full max-w-5xl flex-col gap-8 p-4 md:p-6'>
      <h1 className='text-2xl font-semibold'>Email sending states</h1>
      {STATES.map((s) => (
        <div key={s.name} data-state={s.name} className='flex flex-col gap-2'>
          <p className='text-muted-foreground text-sm'>State: {s.name}</p>
          <DomainsSection
            view={{ ...s.view, idBase: `${s.name.toLowerCase().replace(/ /g, '-')}-` }}
            actions={{ add: noop, check: noop, saveSender: noop }}
          />
        </div>
      ))}
      <div data-state='Loading' className='flex flex-col gap-2'>
        <p className='text-muted-foreground text-sm'>State: Loading</p>
        <DomainsLoading />
      </div>
      <div data-state='No permission' className='flex flex-col gap-2'>
        <p className='text-muted-foreground text-sm'>State: No permission</p>
        <DomainsNoPermission />
      </div>
      {(
        [
          ['Health loading', { kind: 'loading' }],
          ['Health error', { kind: 'error' }],
          ['Health off', { kind: 'off' }],
          [
            'Health empty',
            {
              kind: 'ok',
              state: 'ok',
              enough: false,
              windowDays: 7,
              sent: 40,
              hardRate: 0,
              complaintRate: 0
            }
          ],
          [
            'Healthy',
            {
              kind: 'ok',
              state: 'ok',
              enough: true,
              windowDays: 7,
              sent: 1200,
              hardRate: 0.004,
              complaintRate: 0
            }
          ],
          [
            'Needs attention',
            {
              kind: 'ok',
              state: 'warning',
              enough: true,
              windowDays: 7,
              sent: 900,
              hardRate: 0.025,
              complaintRate: 0.0006
            }
          ],
          [
            'Paused',
            {
              kind: 'ok',
              state: 'paused',
              enough: true,
              windowDays: 7,
              sent: 500,
              hardRate: 0.05,
              complaintRate: 0.002
            }
          ]
        ] as const
      ).map(([name, view]) => (
        <div key={name} data-state={name} className='flex flex-col gap-2'>
          <p className='text-muted-foreground text-sm'>State: {name}</p>
          <HealthCard view={view} />
        </div>
      ))}
    </main>
  );
}
