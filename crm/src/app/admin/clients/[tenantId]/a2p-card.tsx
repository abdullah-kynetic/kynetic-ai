import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  a2pTrackingSummary,
  canTransitionA2pPart,
  A2P_PART_STATUSES,
  type A2pPart,
  type A2pTracking
} from '@/server/messaging';
import { saveA2pStatusAction } from './a2p-actions';

const LABEL: Record<string, string> = {
  not_started: 'Not started',
  submitted: 'Submitted',
  approved: 'Approved',
  rejected: 'Rejected'
};

function Part(props: {
  tenantId: string;
  part: A2pPart;
  title: string;
  data: A2pTracking['brand'];
  canEdit: boolean;
}) {
  const { data } = props;
  const next = A2P_PART_STATUSES.filter((s) => canTransitionA2pPart(data.status, s));
  return (
    <div className='grid gap-2 text-sm'>
      <div className='flex flex-wrap items-center gap-2'>
        <span className='font-medium'>{props.title}</span>
        <Badge variant={data.status === 'approved' ? 'success' : 'outline'}>
          {LABEL[data.status]}
        </Badge>
      </div>
      <p className='text-muted-foreground text-xs'>
        {data.submittedAt ? `Submitted ${data.submittedAt.slice(0, 10)}` : 'Not submitted'}
        {data.decidedAt ? ` · Decided ${data.decidedAt.slice(0, 10)}` : ''}
        {data.reason ? ` · Reason: ${data.reason}` : ''}
      </p>
      {props.canEdit && next.length > 0 && (
        <form action={saveA2pStatusAction} className='flex flex-wrap items-end gap-2'>
          <input type='hidden' name='tenantId' value={props.tenantId} />
          <input type='hidden' name='part' value={props.part} />
          <select
            name='status'
            aria-label={`${props.title} next status`}
            className='border-input bg-background min-h-11 rounded-md border px-3 text-sm'
          >
            {next.map((s) => (
              <option key={s} value={s}>
                {LABEL[s]}
              </option>
            ))}
          </select>
          <Input
            name='reason'
            aria-label={`${props.title} rejection reason`}
            placeholder='Reason (required if rejected)'
            maxLength={500}
            className='min-h-11 w-64'
          />
          <Button type='submit' variant='outline' className='min-h-11'>
            Update
          </Button>
        </form>
      )}
    </div>
  );
}

/** SPEC-1-21: A2P 10DLC brand and campaign status for one client. Status only; Abdullah registers in Twilio. */
export function A2pCard(props: { tenantId: string; tracking: A2pTracking; canEdit: boolean }) {
  return (
    <section className='bg-card rounded-[var(--radius-card)] border p-4 sm:p-5'>
      <h2 className='text-lg font-medium'>Texting registration (A2P 10DLC)</h2>
      <p className='text-muted-foreground mt-1 text-sm' role='status'>
        {a2pTrackingSummary(props.tracking)}
      </p>
      <div className='mt-3 grid gap-4'>
        <Part
          tenantId={props.tenantId}
          part='brand'
          title='Brand'
          data={props.tracking.brand}
          canEdit={props.canEdit}
        />
        <Part
          tenantId={props.tenantId}
          part='campaign'
          title='Campaign'
          data={props.tracking.campaign}
          canEdit={props.canEdit}
        />
      </div>
      <p className='text-muted-foreground mt-3 text-xs'>
        This only records status. Texts stay blocked until the number itself is approved.
      </p>
    </section>
  );
}
