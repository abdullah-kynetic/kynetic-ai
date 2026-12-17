import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { CopyValue } from './copy-value';

// SPEC-6-01 section 10 (domains) and SPEC-6-06 section 10 (health card). Pure views: every state is
// drawn from plain props, so the settings page and the test-only state gallery share one component.
// Status is always written out in words; a chip's color only repeats it.

export type DomainRecordRow = { type: string; name: string; value: string; status?: string };
export type DomainRow = {
  id: string;
  stream: 'system' | 'marketing';
  domain: string;
  status: 'pending' | 'verifying' | 'verified' | 'failed' | 'suspended';
  records: DomainRecordRow[];
  verifiedAt: string | null;
  sender: {
    fromName: string;
    localPart: string;
    replyTo: string | null;
    businessAddress: string | null;
  } | null;
};

/** Form actions the page passes in; the gallery passes none, so its forms post nowhere. */
export type DomainActions = {
  add?: (form: FormData) => Promise<void>;
  check?: (form: FormData) => Promise<void>;
  saveSender?: (form: FormData) => Promise<void>;
};

const STREAM_LABEL = { system: 'Account email', marketing: 'Marketing email' } as const;

const dateLabel = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC'
      }).format(new Date(iso))
    : '';

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className='bg-card flex flex-col gap-4 rounded-[var(--radius-card)] border p-4 md:p-6'
    >
      <h2 className='text-lg font-semibold'>{title}</h2>
      {children}
    </section>
  );
}

function Notice({ tone, children }: { tone: 'info' | 'error'; children: ReactNode }) {
  return (
    <p
      role={tone === 'error' ? 'alert' : 'status'}
      className={
        tone === 'error'
          ? 'border-destructive text-destructive rounded-[var(--radius-card)] border p-3 text-sm'
          : 'rounded-[var(--radius-card)] border p-3 text-sm'
      }
    >
      {children}
    </p>
  );
}

export function DomainsLoading() {
  return (
    <Panel title='Email domains'>
      <p role='status' className='text-sm'>
        Checking your email domains...
      </p>
      <Skeleton className='h-10 w-full' />
      <Skeleton className='h-10 w-full' />
    </Panel>
  );
}

export function DomainsNoPermission() {
  return (
    <Panel title='Email domains'>
      <Notice tone='info'>Only the account owner can change email domains.</Notice>
    </Panel>
  );
}

function StatusChip({ row }: { row: DomainRow }) {
  if (row.status === 'verified')
    return <Badge variant='success'>Verified on {dateLabel(row.verifiedAt)}</Badge>;
  if (row.status === 'failed') return <Badge variant='error'>Not verified</Badge>;
  return <Badge variant='warning'>Waiting for DNS</Badge>;
}

function RecordsTable({ row }: { row: DomainRow }) {
  const failed = row.status === 'failed';
  return (
    <>
      <table className='hidden w-full text-left text-sm md:table'>
        <caption className='sr-only'>DNS records for {row.domain}</caption>
        <thead>
          <tr className='border-b'>
            <th scope='col' className='py-2 pr-3 font-medium'>
              Type
            </th>
            <th scope='col' className='py-2 pr-3 font-medium'>
              Name
            </th>
            <th scope='col' className='py-2 pr-3 font-medium'>
              Value
            </th>
            {failed ? (
              <th scope='col' className='py-2 pr-3 font-medium'>
                Check
              </th>
            ) : null}
            <th scope='col' className='py-2 font-medium'>
              <span className='sr-only'>Copy</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {row.records.map((r) => (
            <tr key={`${r.type}-${r.name}`} className='border-b align-top'>
              <td className='py-2 pr-3'>{r.type}</td>
              <td className='py-2 pr-3 break-all'>{r.name}</td>
              <td className='py-2 pr-3 font-mono text-xs break-all'>{r.value}</td>
              {failed ? <td className='py-2 pr-3'>{recordCheck(r)}</td> : null}
              <td className='py-2'>
                <CopyValue value={r.value} recordName={r.name} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className='flex flex-col gap-3 md:hidden' aria-label={`DNS records for ${row.domain}`}>
        {row.records.map((r) => (
          <li key={`${r.type}-${r.name}`} className='flex flex-col gap-1 rounded-md border p-3'>
            <p className='text-sm'>
              <span className='font-medium'>Type:</span> {r.type}
            </p>
            <p className='text-sm break-all'>
              <span className='font-medium'>Name:</span> {r.name}
            </p>
            <p className='font-mono text-xs break-all'>
              <span className='font-sans text-sm font-medium'>Value:</span> {r.value}
            </p>
            {failed ? <p className='text-sm'>{recordCheck(r)}</p> : null}
            <CopyValue value={r.value} recordName={r.name} />
          </li>
        ))}
      </ul>
    </>
  );
}

const recordCheck = (r: DomainRecordRow) =>
  r.status === 'verified' ? 'Matches' : 'Does not match yet';

function SenderForm({ row, action }: { row: DomainRow; action?: DomainActions['saveSender'] }) {
  const s = row.sender;
  const p = `sender-${row.id}`;
  return (
    <form action={action} className='flex flex-col gap-3'>
      <h3 className='font-medium'>Who the email comes from</h3>
      <input type='hidden' name='stream' value={row.stream} />
      <div className='grid gap-3 md:grid-cols-2'>
        <div className='flex flex-col gap-1'>
          <Label htmlFor={`${p}-name`}>From name</Label>
          <Input id={`${p}-name`} name='fromName' defaultValue={s?.fromName ?? ''} required />
        </div>
        <div className='flex flex-col gap-1'>
          <Label htmlFor={`${p}-local`}>Address before @{row.domain}</Label>
          <Input id={`${p}-local`} name='localPart' defaultValue={s?.localPart ?? ''} required />
        </div>
        <div className='flex flex-col gap-1'>
          <Label htmlFor={`${p}-reply`}>Reply-to address (optional)</Label>
          <Input id={`${p}-reply`} name='replyTo' type='email' defaultValue={s?.replyTo ?? ''} />
        </div>
        <div className='flex flex-col gap-1'>
          <Label htmlFor={`${p}-address`}>Business mailing address</Label>
          <Input
            id={`${p}-address`}
            name='businessAddress'
            defaultValue={s?.businessAddress ?? ''}
            aria-describedby={`${p}-address-help`}
          />
          <p id={`${p}-address-help`} className='text-muted-foreground text-sm'>
            Marketing email must show it.
          </p>
        </div>
      </div>
      <Button type='submit' className='w-fit' disabled={!action}>
        Save sender
      </Button>
    </form>
  );
}

function DomainCard({
  row,
  actions,
  canEdit
}: {
  row: DomainRow;
  actions: DomainActions;
  canEdit: boolean;
}) {
  return (
    <article
      aria-label={`${STREAM_LABEL[row.stream]}: ${row.domain}`}
      className='flex flex-col gap-3 rounded-md border p-4'
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div>
          <p className='text-muted-foreground text-sm'>{STREAM_LABEL[row.stream]}</p>
          <p className='font-medium break-all'>{row.domain}</p>
        </div>
        <StatusChip row={row} />
      </div>
      {row.status === 'failed' ? (
        <Notice tone='error'>
          We could not verify {row.domain}. Check that all records match, then try again.
        </Notice>
      ) : null}
      {row.status !== 'verified' ? (
        <>
          {row.status !== 'failed' ? (
            <p className='text-sm'>
              Add these records where you manage your domain. DNS changes can take up to 48 hours.
            </p>
          ) : null}
          <RecordsTable row={row} />
          {canEdit ? (
            <form action={actions.check}>
              <input type='hidden' name='id' value={row.id} />
              <Button type='submit' variant='outline' disabled={!actions.check}>
                Check again
              </Button>
            </form>
          ) : null}
        </>
      ) : canEdit ? (
        <SenderForm row={row} action={actions.saveSender} />
      ) : null}
    </article>
  );
}

export type DomainsView = {
  rows: DomainRow[];
  canEdit: boolean;
  /** Email marketing module off: the marketing stream is closed; the system row still shows. */
  marketingOn: boolean;
  /** EMAIL_DOMAINS_ENABLED off: nothing can be added or checked. */
  flagOn: boolean;
  /** Kynetic staff see why the switch is off. */
  isStaff: boolean;
  error?: string;
  saved?: string;
  /** Keeps form ids unique when several sections share a page (the state gallery). */
  idBase?: string;
};

export function DomainsSection({
  view,
  actions = {}
}: {
  view: DomainsView;
  actions?: DomainActions;
}) {
  const rows = view.marketingOn ? view.rows : view.rows.filter((r) => r.stream === 'system');
  const canEdit = view.canEdit && view.flagOn;
  const hasMarketing = rows.some((r) => r.stream === 'marketing');
  return (
    <Panel title='Email domains'>
      {!view.marketingOn || !view.flagOn ? (
        <Notice tone='info'>
          Email marketing is not on for your account. Ask Kynetic to turn it on.
          {!view.flagOn && view.isStaff ? (
            <span className='mt-1 block'>
              Staff: email domains are switched off in this environment.
            </span>
          ) : null}
        </Notice>
      ) : null}
      {view.error ? <Notice tone='error'>{view.error}</Notice> : null}
      {view.saved ? <Notice tone='info'>{view.saved}</Notice> : null}
      {rows.length === 0 ? (
        <p className='text-sm'>
          No sending domain yet. Add one so email comes from your business name.
        </p>
      ) : (
        rows.map((row) => <DomainCard key={row.id} row={row} actions={actions} canEdit={canEdit} />)
      )}
      {canEdit && view.marketingOn && !hasMarketing ? (
        <form action={actions.add} className='flex flex-col gap-2 md:flex-row md:items-end'>
          <input type='hidden' name='stream' value='marketing' />
          <div className='flex flex-1 flex-col gap-1'>
            <Label htmlFor={`${view.idBase ?? ''}new-domain`}>Your domain</Label>
            <Input
              id={`${view.idBase ?? ''}new-domain`}
              name='domain'
              placeholder='mail.yourbusiness.com'
              autoComplete='off'
              required
            />
          </div>
          <Button type='submit' disabled={!actions.add}>
            Add domain
          </Button>
        </form>
      ) : null}
    </Panel>
  );
}

// ---- SPEC-6-06 health card ----

export type HealthView =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'off' }
  | {
      kind: 'ok';
      state: 'ok' | 'warning' | 'paused';
      enough: boolean;
      windowDays: number;
      sent: number;
      hardRate: number;
      complaintRate: number;
    };

const pct = (r: number) =>
  `${(r * 100).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 0 })}%`;

const HEALTH_LABEL = { ok: 'Healthy', warning: 'Needs attention', paused: 'Paused' } as const;
const HEALTH_TONE = { ok: 'success', warning: 'warning', paused: 'error' } as const;

export function HealthCard({ view }: { view: HealthView }) {
  return (
    <Panel title='Email health'>
      {view.kind === 'loading' ? (
        <>
          <p role='status' className='text-sm'>
            Loading email health...
          </p>
          <Skeleton className='h-16 w-full' />
        </>
      ) : view.kind === 'error' ? (
        <Notice tone='error'>Could not load email health.</Notice>
      ) : view.kind === 'off' ? (
        <p className='text-sm'>Email marketing is not on for your account.</p>
      ) : !view.enough && view.state === 'ok' ? (
        <p className='text-sm'>Not enough sends yet to measure.</p>
      ) : (
        <>
          <div className='flex items-center gap-2'>
            <Badge variant={HEALTH_TONE[view.state]}>{HEALTH_LABEL[view.state]}</Badge>
            <span className='text-muted-foreground text-sm'>
              Marketing email, last {view.windowDays} days
            </span>
          </div>
          {view.state === 'warning' ? (
            <Notice tone='info'>
              Some emails are bouncing or being reported as spam. Check your list and keep emails
              relevant.
            </Notice>
          ) : null}
          {view.state === 'paused' ? (
            <Notice tone='error'>
              Marketing email is paused to protect your sending reputation. Kynetic has been told
              and will help you restart.
            </Notice>
          ) : null}
          <dl className='grid gap-3 md:grid-cols-3'>
            <div className='rounded-md border p-3'>
              <dt className='text-muted-foreground text-sm'>Emails sent</dt>
              <dd className='text-lg font-semibold'>{view.sent.toLocaleString('en-US')}</dd>
            </div>
            <div className='rounded-md border p-3'>
              <dt className='text-muted-foreground text-sm'>Bounced (address does not exist)</dt>
              <dd className='text-lg font-semibold'>{pct(view.hardRate)}</dd>
            </div>
            <div className='rounded-md border p-3'>
              <dt className='text-muted-foreground text-sm'>Reported as spam</dt>
              <dd className='text-lg font-semibold'>{pct(view.complaintRate)}</dd>
            </div>
          </dl>
        </>
      )}
    </Panel>
  );
}
